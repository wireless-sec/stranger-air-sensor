# 传感器 Agent 模式实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 把三个 sensor 进程（wifi/ble/cellular）统一为"带唯一身份 + 已知位置 + 上报能力"的 agent，使多节点部署时各自的信号读数不再互相覆盖，从而真正启用三角定位。同时把 BLE 设备接入 SignalReading 管线（目前 BLE 完全没记录 sensor_id，无法定位）。

**Architecture:**
- 每个 agent 启动时读 `SENSOR_ID`/`SENSOR_NAME`/`SENSOR_POS_X`/`SENSOR_POS_Y`/`SENSOR_CAPABILITIES`/`SENSOR_VERSION` 环境变量 → 首次心跳时通过 `POST /api/sensor/heartbeat` 注册身份+位置+能力（复用 T4 已有端点，扩展为接收 pos_x/pos_y）→ 之后每轮上传数据时 body 带 `sensor_id` → API 把 SignalReading 按 `(sensor_id, device_mac)` upsert，多节点读数各自独立行 → 雷达路由 `estimate_device_position` 自然拿到 ≥3 个观测点。
- 关键改动：① 心跳端点扩展接收 `pos_x/pos_y/name`（T4 当前只收 capabilities/version）② wifi_sensor 心跳带位置 + BLE/cellular 补 SENSOR_ID + 心跳 ③ ble_routes 补 sensor_id 并记录 SignalReading ④ 部署文档。
- 为什么这样做：复用 T4 已铺好的心跳/能力/健康基建，不新增表/迁移；只补"身份+位置"这条缺失链路，让既有三角定位算法真正工作。

**Tech Stack:** Python 3.12, Flask 3.0.3, SQLAlchemy 2.0.30, scapy 2.5.0, bleak, pytest 8.2.2; React 19 + Ant Design 6（SensorManagement 页面已展示位置，本计划后端补齐后前端无需改）

**Risks:**
- Task 1 改心跳端点（T4 产物）→ 缓解：只新增可选字段 pos_x/pos_y/name，旧心跳 payload 仍兼容
- Task 3 改 ble_routes 共享路由 → 缓解：BLE 上传 body 新增可选 sensor_id，缺省回退 default，不破坏既有上传
- BLE 定位精度本身弱（BLE RSSI 抖动大）→ 缓解：定位管线对 BLE 与 WiFi 一视同仁，质量由 sensor 数量决定；不在本计划引入 BLE 专属校准
- 位置坐标需人工标定 → 缓解：agent 启动日志打印 SENSOR_ID + 位置；SensorManagement 页已有位置列（T6）

---

### Task 1: 心跳端点扩展接收位置与名称

**Depends on:** None
**Files:**
- Modify: `stranger-air-sensor-api/src/api/sensor_routes.py`（`sensor_heartbeat` 端点，T4 新增的约第 233-260 行）
- Modify: `stranger-air-sensor-api/tests/integration/test_sensor_health.py`（追加位置用例）

- [ ] **Step 1: 扩展 sensor_heartbeat 端点 — 接收可选 pos_x/pos_y/name 并 upsert**
文件: `stranger-air-sensor-api/src/api/sensor_routes.py`（`sensor_heartbeat` 函数，T4 新增块）

替换整个 `sensor_heartbeat` 端点函数：

```python
    @app.route('/api/sensor/heartbeat', methods=['POST'])
    def sensor_heartbeat():
        """传感器心跳：upsert 能力/版本/心跳时间/位置/名称。未注册则自动注册。"""
        data = request.get_json()
        if not data or 'sensor_id' not in data:
            return jsonify({'error': 'Missing sensor_id'}), 400

        sensor_id = data['sensor_id']
        caps = data.get('capabilities', [])
        version = data.get('version')
        # v-agent: 位置与名称（多节点三点定位的关键）
        pos_x = data.get('pos_x')
        pos_y = data.get('pos_y')
        name = data.get('name')

        session = next(get_session())
        try:
            sensor = session.query(Sensor).filter(Sensor.sensor_id == sensor_id).first()
            if sensor:
                sensor.last_heartbeat_at = datetime.now()
                sensor.version = version or sensor.version
                if caps:
                    sensor.capabilities = json.dumps(caps)
                # 位置/名称：仅当心跳携带时刷新（允许后续修改）
                if pos_x is not None:
                    sensor.pos_x = pos_x
                if pos_y is not None:
                    sensor.pos_y = pos_y
                if name:
                    sensor.name = name
            else:
                sensor = Sensor(
                    sensor_id=sensor_id,
                    name=name,
                    pos_x=pos_x,
                    pos_y=pos_y,
                    capabilities=json.dumps(caps) if caps else "[]",
                    version=version,
                    last_heartbeat_at=datetime.now(),
                    is_active=True,
                )
                session.add(sensor)
            session.commit()
            return jsonify({
                'ok': True,
                'sensor_id': sensor_id,
                'pos_x': sensor.pos_x,
                'pos_y': sensor.pos_y,
            })
        except Exception as e:
            session.rollback()
            logger.error(f"Heartbeat failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
```

- [ ] **Step 2: 追加位置 upsert 集成测试 — 覆盖心跳带位置注册与更新**

在 `stranger-air-sensor-api/tests/integration/test_sensor_health.py` 末尾追加：

```python
def test_heartbeat_registers_position(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    res = client.post("/api/sensor/heartbeat", json={
        "sensor_id": "livingroom",
        "name": "客厅节点",
        "pos_x": 1.5,
        "pos_y": 2.0,
        "capabilities": ["wifi_monitor"],
    })
    assert res.status_code == 200
    body = res.get_json()
    assert body["pos_x"] == 1.5
    assert body["pos_y"] == 2.0
    lst = client.get("/api/sensors").get_json()
    s = next(x for x in lst if x["sensor_id"] == "livingroom")
    assert s["pos_x"] == 1.5 and s["pos_y"] == 2.0 and s["name"] == "客厅节点"


def test_heartbeat_updates_position(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    client.post("/api/sensor/heartbeat", json={"sensor_id": "n", "pos_x": 0.0, "pos_y": 0.0})
    client.post("/api/sensor/heartbeat", json={"sensor_id": "n", "pos_x": 3.3, "pos_y": 4.4})
    lst = client.get("/api/sensors").get_json()
    s = next(x for x in lst if x["sensor_id"] == "n")
    assert s["pos_x"] == 3.3 and s["pos_y"] == 4.4
```

- [ ] **Step 3: 验证心跳位置端点**

```bash
cd stranger-air-sensor-api
./.venv/bin/python -m pytest tests/integration/test_sensor_health.py -q
```

Expected:
  - Exit code: 0
  - Output contains: "6 passed"（原 4 + 新 2）
  - Output does NOT contain: "FAIL"

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-api/src/api/sensor_routes.py stranger-air-sensor-api/tests/integration/test_sensor_health.py && git commit -m "feat(api): accept pos_x/pos_y/name in sensor heartbeat for multi-node positioning"`

---

### Task 2: WiFi sensor agent 化 — 心跳带位置 + 启动日志

**Depends on:** Task 1
**Files:**
- Modify: `stranger-air-sensor-api/src/sensor/wifi_sensor.py:41-47`（配置块）+ `send_heartbeat` 函数 + `main` 启动日志

- [ ] **Step 1: 扩展 wifi_sensor 配置块 — 增加位置与名称环境变量**
文件: `stranger-air-sensor-api/src/sensor/wifi_sensor.py:41-47`（替换 SENSOR_ID/SENSOR_CAPABILITIES/SENSOR_VERSION 块）

```python
# stranger-air-sensor-api/src/sensor/wifi_sensor.py:41-47（替换该配置块）
SENSOR_ID = os.environ.get("SENSOR_ID", "default")
SENSOR_NAME = os.environ.get("SENSOR_NAME")
# 该 agent 在平面图上的坐标（米）—— 三点定位的关键
SENSOR_POS_X = os.environ.get("SENSOR_POS_X")
SENSOR_POS_Y = os.environ.get("SENSOR_POS_Y")
SENSOR_CAPABILITIES = os.environ.get("SENSOR_CAPABILITIES", "wifi_monitor")
SENSOR_VERSION = os.environ.get("SENSOR_VERSION", "1.0.0")


def _pos(name):
    """把环境变量解析为 float 或 None。"""
    try:
        return float(os.environ.get(name)) if os.environ.get(name) not in (None, "") else None
    except (TypeError, ValueError):
        return None
```

- [ ] **Step 2: 修改 send_heartbeat — 上报位置与名称**
文件: `stranger-air-sensor-api/src/sensor/wifi_sensor.py`（`send_heartbeat` 函数，T4 新增）

替换整个 `send_heartbeat` 函数：

```python
def send_heartbeat():
    """向 API 上报心跳与能力/位置，供传感器管理页判定在线与三点定位。"""
    try:
        requests.post(
            f"{API_BASE_URL}/api/sensor/heartbeat",
            json={
                "sensor_id": SENSOR_ID,
                "name": SENSOR_NAME,
                "pos_x": _pos("SENSOR_POS_X"),
                "pos_y": _pos("SENSOR_POS_Y"),
                "capabilities": SENSOR_CAPABILITIES.split(","),
                "version": SENSOR_VERSION,
            },
            timeout=5,
        )
    except requests.RequestException as e:
        logger.debug(f"Heartbeat failed: {e}")
```

- [ ] **Step 3: main 启动日志打印身份与位置 — 便于部署核对**
文件: `stranger-air-sensor-api/src/sensor/wifi_sensor.py`（`main` 函数开头的日志块，约第 347-350 行）

替换 `main` 开头的日志块：

```python
    logger.info(f"=== WiFi Sensor Starting (ID: {SENSOR_ID}) ===")
    logger.info(f"API: {API_BASE_URL}")
    logger.info(f"PHY: {WIFI_PHY}, Monitor: {MONITOR_IFACE}")
    logger.info(f"Channels: {CHANNELS}, Hop interval: {HOP_INTERVAL}s")
    logger.info(f"Position: ({_pos('SENSOR_POS_X')}, {_pos('SENSOR_POS_Y')})  "
                f"Capabilities: {SENSOR_CAPABILITIES}")
```

- [ ] **Step 4: 验证 wifi_sensor 语法与导入**

```bash
cd stranger-air-sensor-api
export PYTHONPATH=.
./.venv/bin/python -c "import ast; ast.parse(open('src/sensor/wifi_sensor.py').read()); print('syntax OK')"
```

Expected:
  - Exit code: 0
  - Output contains: "syntax OK"

- [ ] **Step 5: 提交**
Run: `git add stranger-air-sensor-api/src/sensor/wifi_sensor.py && git commit -m "feat(sensor): wifi agent reports position and name in heartbeat"`

---

### Task 3: BLE/cellular sensor agent 化 — 补 SENSOR_ID + 心跳 + 上传带 sensor_id

**Depends on:** Task 1
**Files:**
- Modify: `stranger-air-sensor-api/src/sensor/ble_sensor.py:37-40`（配置）+ `upload_data`（body 带 sensor_id）+ `main`（心跳）+ 启动日志
- Modify: `stranger-air-sensor-api/src/sensor/cellular_sensor.py`（配置 + 上传 body + 心跳 + 日志）

- [ ] **Step 1: ble_sensor 配置块 — 补 SENSOR_ID/位置/能力/版本**
文件: `stranger-air-sensor-api/src/sensor/ble_sensor.py:37-40`（替换配置块）

```python
# stranger-air-sensor-api/src/sensor/ble_sensor.py:37-40（替换该配置块）
API_BASE_URL = os.environ.get("SENSOR_API_URL", "http://localhost:48297")
SCAN_TIMEOUT = int(os.environ.get("BLE_SCAN_TIMEOUT", "10"))
SCAN_INTERVAL = int(os.environ.get("BLE_SCAN_INTERVAL", "5"))
LOG_LEVEL = os.environ.get("BLE_LOG_LEVEL", "INFO")
SENSOR_ID = os.environ.get("SENSOR_ID", "default")
SENSOR_NAME = os.environ.get("SENSOR_NAME")
SENSOR_CAPABILITIES = os.environ.get("SENSOR_CAPABILITIES", "ble_scan")
SENSOR_VERSION = os.environ.get("SENSOR_VERSION", "1.0.0")


def _pos(name):
    try:
        return float(os.environ.get(name)) if os.environ.get(name) not in (None, "") else None
    except (TypeError, ValueError):
        return None
```

- [ ] **Step 2: ble_sensor upload_data — body 带 sensor_id**
文件: `stranger-air-sensor-api/src/sensor/ble_sensor.py`（`upload_data` 内的 `requests.post`，约第 154-159 行）

替换该 post 调用：

```python
        resp = requests.post(
            f"{API_BASE_URL}/api/sensor/ble",
            json={"devices": devices, "sensor_id": SENSOR_ID},
            timeout=15,
        )
```

- [ ] **Step 3: ble_sensor 新增 send_heartbeat + main 调用**
文件: `stranger-air-sensor-api/src/sensor/ble_sensor.py`（在 `upload_data` 之后、`main` 之前新增 `send_heartbeat`；在 `main` 的 `upload_data()` 之后追加 `send_heartbeat()`）

在 `upload_data` 函数之后新增：

```python
def send_heartbeat():
    """向 API 上报心跳与能力/位置。"""
    try:
        requests.post(
            f"{API_BASE_URL}/api/sensor/heartbeat",
            json={
                "sensor_id": SENSOR_ID,
                "name": SENSOR_NAME,
                "pos_x": _pos("SENSOR_POS_X"),
                "pos_y": _pos("SENSOR_POS_Y"),
                "capabilities": SENSOR_CAPABILITIES.split(","),
                "version": SENSOR_VERSION,
            },
            timeout=5,
        )
    except requests.RequestException as e:
        logger.debug(f"Heartbeat failed: {e}")
```

在 `main` 循环内 `upload_data()` 之后追加（约第 203 行后）：

```python
            upload_data()
            send_heartbeat()
```

并在 `main` 开头日志块（约第 177-179 行）追加位置行：

```python
    logger.info("=== BLE Sensor Starting ===")
    logger.info(f"API: {API_BASE_URL}, ID: {SENSOR_ID}")
    logger.info(f"Scan timeout: {SCAN_TIMEOUT}s, interval: {SCAN_INTERVAL}s")
    logger.info(f"Position: ({_pos('SENSOR_POS_X')}, {_pos('SENSOR_POS_Y')})  "
                f"Capabilities: {SENSOR_CAPABILITIES}")
```

- [ ] **Step 4: cellular_sensor 同样补 SENSOR_ID + 心跳 + 上传带 sensor_id**
文件: `stranger-air-sensor-api/src/sensor/cellular_sensor.py`

先读该文件确认配置块与上传 post 的精确位置，然后：
- 配置块补 `SENSOR_ID`/`SENSOR_NAME`/`SENSOR_CAPABILITIES`(默认 "cellular")/`SENSOR_VERSION` + `_pos` 辅助函数（同 ble）
- 上传 body 加 `"sensor_id": SENSOR_ID`
- 新增 `send_heartbeat`（同 ble）
- `main` 循环 upload 之后调用 `send_heartbeat()` + 启动日志打印身份/位置

（实现时参照 ble_sensor 的同构改法。cellular_sensor 的上报端点为 `/api/sensor/cellular` 或类似，按实际代码为准——先 grep 确认。）

- [ ] **Step 5: 验证 ble/cellular 语法**

```bash
cd stranger-air-sensor-api
export PYTHONPATH=.
./.venv/bin/python -c "import ast; [ast.parse(open(f).read()) for f in ['src/sensor/ble_sensor.py','src/sensor/cellular_sensor.py']]; print('syntax OK')"
```

Expected:
  - Exit code: 0
  - Output contains: "syntax OK"

- [ ] **Step 6: 提交**
Run: `git add stranger-air-sensor-api/src/sensor/ble_sensor.py stranger-air-sensor-api/src/sensor/cellular_sensor.py && git commit -m "feat(sensor): ble/cellular agents report identity, position and heartbeat"`

---

### Task 4: BLE 路由记录 sensor_id 与 SignalReading（接入定位管线）

**Depends on:** Task 3
**Files:**
- Modify: `stranger-air-sensor-api/src/api/ble_routes.py`（接收 sensor_id，记录 SignalReading）

- [ ] **Step 1: 先读 ble_routes.py 确认上传处理结构与 import**
读 `stranger-air-sensor-api/src/api/ble_routes.py` 全文，定位：上传端点函数、device 遍历循环、import 区。记录关键行号。

- [ ] **Step 2: ble_routes 接收 sensor_id + 记录 SignalReading**
文件: `stranger-air-sensor-api/src/api/ble_routes.py`

在 import 区补 `Sensor`, `SignalReading`（从 `src.models`）。

在上传端点函数内：
- 顶部读 `sensor_id = data.get('sensor_id', 'default')`
- 在每个 BLE device 的处理循环里，若有 `signal_strength`（BLE device dict 的 `signal_strength`/`rssi` 字段——按实际字段名），按 `(sensor_id, mac_address)` upsert 一条 `SignalReading`（参照 wifi sensor_routes.py:135-153 的写法：查现有 reading → 更新或新建，distance 用 `round(10 ** ((abs(sig) - 30) / 20), 1)`）。
- 循环结束后已有的 `session.commit()` 会一并提交 SignalReading。

实现时严格参照 `sensor_routes.py:135-153` 的 SignalReading upsert 模式，保持一致。

- [ ] **Step 3: 验证 BLE 路由回归 + 新增定位读数**
先跑既有 BLE 集成测试确认不破坏：

```bash
cd stranger-air-sensor-api
./.venv/bin/python -m pytest tests/ -q
```

Expected:
  - Exit code: 0
  - Output contains: "passed"
  - Output does NOT contain: "FAIL"

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-api/src/api/ble_routes.py && git commit -m "feat(api): record BLE sensor_id and SignalReading for positioning pipeline"`

---

### Task 5: Agent 部署文档

**Depends on:** None（可并行于 Task 1-4，但放最后便于汇总所有 env 变量）
**Files:**
- Create: `stranger-air-sensor-api/docs/AGENT_DEPLOYMENT.md`

- [ ] **Step 1: 创建 Agent 部署文档 — env 变量清单 + 多节点三点定位示例 + systemd 模板**

```markdown
# 传感器 Agent 部署指南

本系统通过多台**传感器 agent** 分布在不同位置，实现对 WiFi/BLE/蜂窝设备的无感知检测与三点定位。

## 1. Agent 身份与位置（关键）

每个 agent 通过环境变量声明自己的身份与坐标。**三点定位需要 ≥3 个空间分离、各自带坐标的 agent。**

| 环境变量 | 说明 | 示例 |
|---------|------|------|
| `SENSOR_ID` | 节点唯一 ID | `livingroom` |
| `SENSOR_NAME` | 人类可读名称 | `客厅节点` |
| `SENSOR_POS_X` | 平面图 X 坐标（米） | `1.5` |
| `SENSOR_POS_Y` | 平面图 Y 坐标（米） | `2.0` |
| `SENSOR_CAPABILITIES` | 能力标签（逗号分隔） | `wifi_monitor` |
| `SENSOR_VERSION` | 版本 | `1.0.0` |
| `SENSOR_API_URL` | API 地址 | `http://192.168.1.10:48297` |

## 2. 三节点部署示例（三点定位）

```bash
# 节点 A：客厅（原点）
SENSOR_ID=livingroom SENSOR_NAME=客厅 SENSOR_POS_X=0 SENSOR_POS_Y=0 \
  sudo -E ./.venv/bin/python src/sensor/wifi_sensor.py &

# 节点 B：卧室
SENSOR_ID=bedroom SENSOR_NAME=卧室 SENSOR_POS_X=5 SENSOR_POS_Y=0 \
  sudo -E ./.venv/bin/python src/sensor/wifi_sensor.py &

# 节点 C：阳台
SENSOR_ID=balcony SENSOR_NAME=阳台 SENSOR_POS_X=2.5 SENSOR_POS_Y=6 \
  sudo -E ./.venv/bin/python src/sensor/wifi_sensor.py &
```

启动后每个 agent 会：
1. 首次心跳注册身份 + 坐标 + 能力到 `/api/sensor/heartbeat`
2. 每轮抓包上传时 body 带 `sensor_id`，信号读数按 `(sensor_id, device_mac)` 独立存储
3. 雷达页 `/api/radar` 据此做三边定位

## 3. 能力组合

一台 agent 可同时跑多种传感器（如 WiFi + BLE），通过逗号分隔声明能力：

```bash
SENSOR_CAPABILITIES=wifi_monitor,ble_scan SENSOR_ID=node1 ...
```

> 注：WiFi 与 BLE 需分别运行 `wifi_sensor.py` 与 `ble_sensor.py`，两者共用同一组 `SENSOR_ID`/位置 env 即可归为同一物理节点。

## 4. systemd 持久化（可选）

```ini
# /etc/systemd/system/sas-wifi-livingroom.service
[Unit]
Description=SAS WiFi Sensor (livingroom)
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/stranger-air-sensor/stranger-air-sensor-api
Environment=SENSOR_ID=livingroom
Environment=SENSOR_NAME=客厅
Environment=SENSOR_POS_X=0
Environment=SENSOR_POS_Y=0
Environment=SENSOR_API_URL=http://192.168.1.10:48297
ExecStart=/opt/stranger-air-sensor/stranger-air-sensor-api/.venv/bin/python src/sensor/wifi_sensor.py
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now sas-wifi-livingroom
```

## 5. 标定位置的建议

- 坐标单位为**米**，原点任选（通常选一个节点为 (0,0)）
- 三点定位对位置精度敏感，建议用卷尺实测节点间距
- 节点应**空间分离**（不要挤在同一角落），否则三圆交点退化
- 在「系统管理 → 传感器管理」页面可查看每个 agent 的在线状态与坐标
```

- [ ] **Step 2: 提交**
Run: `git add stranger-air-sensor-api/docs/AGENT_DEPLOYMENT.md && git commit -m "docs: add sensor agent deployment guide with multi-node positioning"`

---

## 全量回归验证（执行完所有 Task 后）

- [ ] **API 全量测试**

```bash
cd stranger-air-sensor-api
./.venv/bin/python -m pytest -q
```

Expected: Exit code 0, contains "passed", no "FAIL"

- [ ] **前端构建**

```bash
cd stranger-air-sensor-web
npm run build
```

Expected: Exit code 0

- [ ] **迁移确认（无新迁移）**

```bash
cd stranger-air-sensor-api
./.venv/bin/alembic current
```

Expected: 输出 "012 (head)"（本计划无新迁移，复用 T4 的 Sensor 字段）
