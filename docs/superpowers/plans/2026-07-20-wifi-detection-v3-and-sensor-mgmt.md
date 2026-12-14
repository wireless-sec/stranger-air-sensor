# WiFi 陌生人检测 v3 + 传感器管理页面 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 两条线并行推进——(1) 把 WiFi 陌生人检测从「单次观测静态评分」升级为「带驻留时长/复发节奏/同聚类轮换累积」的动态评分，降低误报、提升对反复来访陌生人的捕获；(2) 新增「系统管理 → 传感器管理」页面，展示探测系统所需的传感器能力清单（WiFi/BLE/蜂窝）与每个已注册传感器的在线状态、能力、位置、心跳健康。

**Architecture:**
- 检测线：Probe 上传 → `upload_probes` 计算该 MAC 自首次出现以来的 `dwell_seconds` → `detect_stranger(... dwell_seconds=..., recurrence_count=...)` → `compute_risk_score` 新增驻留窗口分（短驻留加分）与复发节奏分（多次来访加分）→ upsert 告警。复用现有 `Device.first_seen`/`last_seen`，不新增表。
- 传感器管理线：传感器进程启动时上报 capabilities（`["wifi_monitor","ble_scan","cellular"]`）+ 心跳（POST `/api/sensor/heartbeat`）→ API 在 `sensors` 表刷 `last_heartbeat_at`/`capabilities`/`version` → `/api/sensors` 列表返回健康状态（`active`/`stale`/`offline`，依据 `last_heartbeat_at` 与 `heartbeat_timeout_sec`）→ 前端 SensorManagement 页消费，并静态展示探测系统所需能力清单（能力名 + 是否已就绪）。
- 关键组件：扩展 `Sensor` 模型（capabilities/last_heartbeat_at/heartbeat_timeout_sec/version/last_seen_sensor_type）；扩展 `stranger_detection_service`（评分函数 + `detect_stranger` 接收驻留/复发动能参数）；新增心跳端点与能力清单端点；新增前端页面与菜单。

**Tech Stack:** Python 3.12, Flask 3.0.3, SQLAlchemy 2.0.30, Alembic 1.13.1, PostgreSQL 15 / SQLite（测试）, Redis 5.0.7, scapy 2.5.0, pytest 8.2.2; React 19 + Ant Design 6 + TypeScript 5 + Vite 8

**Risks:**
- Task 2 修改 `compute_risk_score` / `detect_stranger` 签名 → 缓解：新增参数均带默认值，BLE 路由现有调用不变
- Task 1 给共享 `Sensor` 模型加字段 + JSON 列 → 缓解：迁移全部 `server_default`/nullable，纯增量；SQLite 测试靠 `Base.metadata.create_all` 自动建表
- Task 4 改 `sensor_mgmt_routes` 与 `sensor_routes` → 缓解：只新增端点、只新增 list_sensors 字段，不改既有端点签名
- Task 6 改 `App.tsx` 菜单 → 缓解：纯增量菜单项 + 路由，不改既有
- 心跳判定阈值默认值需合理 → 缓解：`heartbeat_timeout_sec` 默认 120s，可被环境变量覆盖

---

### Task 1: Sensor 模型扩展 + 迁移 012

**Depends on:** None
**Files:**
- Create: `stranger-air-sensor-api/alembic/versions/012_add_sensor_capability_health.py`
- Modify: `stranger-air-sensor-api/src/models/sensor.py:11-21`
- Modify: `stranger-air-sensor-api/src/models/__init__.py`（确认已导出 Sensor，无需改动则跳过）

- [ ] **Step 1: 创建迁移 012 — 给 sensors 加 capabilities/last_heartbeat_at/heartbeat_timeout_sec/version/last_seen_sensor_type**

```python
# stranger-air-sensor-api/alembic/versions/012_add_sensor_capability_health.py
"""add sensor capabilities, heartbeat and version fields

Revision ID: 012
Revises: 011
Create Date: 2026-07-20
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '012'
down_revision: Union[str, None] = '011'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 探测系统能力（JSON 数组，如 ["wifi_monitor","ble_scan","cellular"]）
    op.add_column('sensors', sa.Column('capabilities', sa.Text(), nullable=True,
                                       server_default='[]'))
    # 最近一次心跳时间（健康判定依据）
    op.add_column('sensors', sa.Column('last_heartbeat_at', sa.DateTime(), nullable=True))
    # 心跳超时阈值（秒），超过则视为 stale
    op.add_column('sensors', sa.Column('heartbeat_timeout_sec', sa.Integer(),
                                        nullable=False, server_default='120'))
    # 传感器进程版本字符串
    op.add_column('sensors', sa.Column('version', sa.String(32), nullable=True))
    # 该传感器最近上报的数据类型（wifi / ble / cellular），用于能力校验
    op.add_column('sensors', sa.Column('last_seen_sensor_type', sa.String(16), nullable=True))


def downgrade() -> None:
    op.drop_column('sensors', 'last_seen_sensor_type')
    op.drop_column('sensors', 'version')
    op.drop_column('sensors', 'heartbeat_timeout_sec')
    op.drop_column('sensors', 'last_heartbeat_at')
    op.drop_column('sensors', 'capabilities')
```

- [ ] **Step 2: 扩展 Sensor 模型 — 增加能力/心跳/版本字段**
文件: `stranger-air-sensor-api/src/models/sensor.py:11-21`（替换整个 Sensor 类）

```python
# 替换 stranger-air-sensor-api/src/models/sensor.py:11-21
class Sensor(Base, TimestampMixin):
    """已注册的传感器节点"""
    __tablename__ = "sensors"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sensor_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True, comment="Unique sensor identifier")
    name: Mapped[Optional[str]] = mapped_column(String(100), nullable=True, comment="Human-readable name")
    pos_x: Mapped[Optional[float]] = mapped_column(Float, nullable=True, comment="X position in meters (relative to origin)")
    pos_y: Mapped[Optional[float]] = mapped_column(Float, nullable=True, comment="Y position in meters (relative to origin)")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, comment="Whether this sensor is active")
    # 探测能力（JSON 字符串，如 ["wifi_monitor","ble_scan","cellular"]）
    capabilities: Mapped[Optional[str]] = mapped_column(Text, nullable=False, server_default="[]", comment="JSON array of capability tags")
    # 最近一次心跳时间，用于健康判定
    last_heartbeat_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    # 心跳超时阈值（秒）
    heartbeat_timeout_sec: Mapped[int] = mapped_column(Integer, default=120, nullable=False)
    # 传感器进程版本
    version: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    # 最近上报的数据类型
    last_seen_sensor_type: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
```

同步修改该文件顶部 import（在现有 import 基础上补 `Text` 和 `datetime`）：

```python
# stranger-air-sensor-api/src/models/sensor.py:3-8（替换 import 块）
from datetime import datetime
from typing import Optional

from sqlalchemy import Integer, String, Float, Boolean, Text
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin
```

- [ ] **Step 3: 验证迁移与模型一致 — alembic head 推进 + 模型可建表**

```bash
cd stranger-air-sensor-api
export PYTHONPATH=.
./.venv/bin/alembic upgrade head
./.venv/bin/python -c "from src.models import Base, Sensor; import json; [c.name for c in Sensor.__table__.columns]; print('OK', [c.name for c in Sensor.__table__.columns])"
```

Expected:
  - Exit code: 0
  - alembic 输出包含 "Running upgrade 011 -> 012"
  - python 输出包含 "capabilities" 和 "last_heartbeat_at"

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-api/alembic/versions/012_add_sensor_capability_health.py stranger-air-sensor-api/src/models/sensor.py && git commit -m "feat(api): add sensor capabilities/heartbeat/version fields via migration 012"`

---

### Task 2: 陌生人检测评分增强（驻留窗口 + 复发节奏）+ 单测

**Depends on:** None（纯函数，不依赖 Task 1）
**Files:**
- Modify: `stranger-air-sensor-api/src/services/stranger_detection_service.py:59-112`（新增两个评分函数 + 改 compute_risk_score）
- Modify: `stranger-air-sensor-api/src/services/stranger_detection_service.py:169-228`（detect_stranger 接收 dwell_seconds/recurrence_count）
- Create: `stranger-air-sensor-api/tests/unit/test_stranger_detection_v3.py`

- [ ] **Step 1: 新增驻留窗口评分函数 + 复发节奏评分函数 — 在 stranger_detection_service.py 顶部新增**

在 `stranger-air-sensor-api/src/services/stranger_detection_service.py` 的 `_vendor_score` 函数之后（约第 95 行后）插入两个新函数：

```python
def _dwell_window_score(dwell_seconds: Optional[float]) -> int:
    """
    驻留时长窗口分：刚出现（短驻留）更像陌生人在路过。
    第一档：≤2 分钟（典型访客路过）→ +15
    第二档：≤10 分钟 → +8
    第三档：≤1 小时 → +3
    长驻留（>1 小时常驻设备）→ 0（更可能是常驻，交给驻留白名单处理）
    """
    if dwell_seconds is None:
        return 0
    if dwell_seconds <= 120:
        return 15
    if dwell_seconds <= 600:
        return 8
    if dwell_seconds <= 3600:
        return 3
    return 0


def _recurrence_score(recurrence_count: int) -> int:
    """
    复发节奏分：非已知设备多次来访（跨多个告警冷却周期仍反复出现）更可疑。
    recurrence_count = 历史累计触发告警的次数。
    """
    if recurrence_count >= 3:
        return 12
    if recurrence_count == 2:
        return 6
    return 0
```

- [ ] **Step 2: 修改 compute_risk_score 以纳入新分项 — 接收 dwell_seconds 与 recurrence_count**
文件: `stranger-air-sensor-api/src/services/stranger_detection_service.py:97-112`（替换整个 compute_risk_score）

```python
def compute_risk_score(is_random: bool,
                       signal_strength: Optional[int],
                       seen_days: int,
                       now: datetime,
                       is_clustered: bool = False,
                       vendor: str = "",
                       dwell_seconds: Optional[float] = None,
                       recurrence_count: int = 0) -> int:
    """计算 0-100 的复合风险分。v3 新增驻留窗口 + 复发节奏。"""
    score = 0
    score += 12 if is_random else 35          # MAC 类型
    score += _novelty_score(seen_days)         # 新颖度
    score += _proximity_score(signal_strength) # 接近度
    score += _time_of_day_score(now)           # 时段
    score += _vendor_score(vendor)             # 厂商
    if is_clustered:
        score -= 8                             # 已聚类的随机 MAC 新颖度更低
    score += _dwell_window_score(dwell_seconds)   # v3: 短驻留加分
    score += _recurrence_score(recurrence_count)   # v3: 反复来访加分
    return max(0, min(100, score))
```

- [ ] **Step 3: 修改 detect_stranger 以计算驻留时长并传入评分 — 接收并复用 recurrence_count**
文件: `stranger-air-sensor-api/src/services/stranger_detection_service.py:169-228`（替换整个 detect_stranger）

```python
def detect_stranger(session: Session, device: Device, mac_address: str,
                    ssid: Optional[str], signal_strength: Optional[int],
                    is_random: bool, is_new_device: bool,
                    is_clustered: bool = False, cluster_label: Optional[str] = None,
                    vendor: str = "", now: Optional[datetime] = None,
                    device_type: str = "wifi") -> Optional[dict]:
    """
    对一次设备观测做统一陌生人判定。返回告警 payload（需 publish）或 None（不发告警）。

    v3 改进：
    - 计算该 MAC 自 first_seen 以来的驻留时长 dwell_seconds，传入评分（短驻留加分）
    - 复发节奏：基于该设备历史已触发告警的次数（由 StrangerAlert 表统计）加分
    """
    if now is None:
        now = datetime.now()

    update_seen_stats(device, now)

    # 2. 驻留自动白名单
    if not device.is_known and should_auto_whitelist(device):
        device.is_known = True
        device.is_auto_whitelisted = True
        logger.info(f"Auto-whitelisted resident device {mac_address} "
                    f"(seen_days={device.seen_days}, seen_count={device.seen_count})")
        return None

    # 3. 已知设备（含刚自动白名单的）不发告警
    if device.is_known:
        return None

    # v3: 驻留时长（秒）—— 从首次出现到当前
    dwell_seconds: Optional[float] = None
    if device.create_time is not None:
        dwell_seconds = (now - device.create_time).total_seconds()

    # v3: 复发次数 —— 该设备历史累计未处理/已处理告警数
    recurrence_count = session.query(StrangerAlert).filter(
        StrangerAlert.device_mac == mac_address
    ).count()

    # 4. 风险评分 + 持久化
    score = compute_risk_score(
        is_random, signal_strength, device.seen_days or 0,
        now, is_clustered=is_clustered, vendor=vendor,
        dwell_seconds=dwell_seconds, recurrence_count=recurrence_count,
    )
    level = score_to_level(score)
    message = level_message(level, mac_address, score, is_random, cluster_label)
    record_stranger_alert(
        session, device_type, mac_address, level, score, message,
        ssid=ssid, signal_strength=signal_strength, cluster_id=device.cluster_id,
    )

    # 5. 是否触发推送
    if not (is_new_device or should_re_alert(device, now)):
        return None

    device.last_alerted_at = now
    return {
        "device_type": device_type,
        "mac_address": mac_address,
        "ssid": ssid,
        "signal_strength": signal_strength,
        "is_random_mac": is_random,
        "alert_level": level,
        "risk_score": score,
        "message": message,
        "timestamp": now.isoformat(),
    }
```

注：`detect_stranger` 调用方（sensor_routes、ble_routes）签名不变（dwell/recurrence 在内部计算），无需改调用点。`compute_risk_score` 的新参数有默认值，BLE 路由若有直接调用也不受影响。

- [ ] **Step 4: 创建 v3 评分单元测试 — 覆盖驻留窗口 + 复发节奏 + 边界**

```python
# stranger-air-sensor-api/tests/unit/test_stranger_detection_v3.py
# -*- coding: utf-8 -*-
"""v3 评分增强：驻留窗口分 + 复发节奏分的纯函数单测。"""
from datetime import datetime

from src.services.stranger_detection_service import (
    _dwell_window_score, _recurrence_score, compute_risk_score, score_to_level,
)


NOW = datetime(2026, 7, 20, 15, 0, 0)


def test_dwell_window_score_monotonic():
    # 短驻留高分，长驻留归零
    assert _dwell_window_score(30) == 15
    assert _dwell_window_score(120) == 15
    assert _dwell_window_score(300) == 8
    assert _dwell_window_score(600) == 8
    assert _dwell_window_score(1800) == 3
    assert _dwell_window_score(3600) == 3
    assert _dwell_window_score(7200) == 0


def test_dwell_window_score_none_returns_zero():
    assert _dwell_window_score(None) == 0


def test_recurrence_score_thresholds():
    assert _recurrence_score(0) == 0
    assert _recurrence_score(1) == 0
    assert _recurrence_score(2) == 6
    assert _recurrence_score(3) == 12
    assert _recurrence_score(10) == 12


def test_compute_risk_score_includes_dwell_and_recurrence():
    base = compute_risk_score(
        is_random=False, signal_strength=-50, seen_days=1,
        now=NOW, vendor="", dwell_seconds=None, recurrence_count=0,
    )
    with_dwell_rec = compute_risk_score(
        is_random=False, signal_strength=-50, seen_days=1,
        now=NOW, vendor="", dwell_seconds=30, recurrence_count=3,
    )
    # 驻留 +15 + 复发 +12 = +27
    assert with_dwell_rec - base == 27


def test_compute_risk_score_clamped_to_100():
    very_high = compute_risk_score(
        is_random=False, signal_strength=-40, seen_days=1,
        now=NOW, vendor="apple", dwell_seconds=30, recurrence_count=10,
    )
    assert very_high <= 100


def test_score_to_level_boundaries_stable():
    # 确认 v3 加分不破坏既有等级阈值
    assert score_to_level(34) == "low"
    assert score_to_level(35) == "medium"
    assert score_to_level(64) == "medium"
    assert score_to_level(65) == "high"
```

- [ ] **Step 5: 验证 v3 评分单测**

```bash
cd stranger-air-sensor-api
./.venv/bin/python -m pytest tests/unit/test_stranger_detection_v3.py -q
```

Expected:
  - Exit code: 0
  - Output contains: "6 passed"
  - Output does NOT contain: "FAIL" or "Error"

并回归全量单测确保未破坏既有：

```bash
./.venv/bin/python -m pytest tests/unit/ -q
```

Expected:
  - Exit code: 0
  - Output contains: "passed"

- [ ] **Step 6: 提交**
Run: `git add stranger-air-sensor-api/src/services/stranger_detection_service.py stranger-air-sensor-api/tests/unit/test_stranger_detection_v3.py && git commit -m "feat(api): add dwell-window and recurrence risk scoring to stranger detection v3"`

---

### Task 3: 探针上传路由接入 v3 评分（确认无需改调用点）

**Depends on:** Task 2
**Files:**
- Modify: `stranger-air-sensor-api/src/api/sensor_routes.py:169-200`（确认 detect_stranger 调用仍兼容 + 验证回归）

- [ ] **Step 1: 核对 upload_probes 调用 detect_stranger 的签名兼容性**

文件: `stranger-air-sensor-api/src/api/sensor_routes.py:189-194`

当前调用为：
```python
alert_payload = detect_stranger(
    session, device, mac_address, ssid, sig,
    is_random=device.is_random_mac, is_new_device=is_new_device,
    is_clustered=bool(cluster_id), cluster_label=cluster_label,
    vendor=vendor, device_type="wifi",
)
```

Task 2 的 `detect_stranger` 签名未变（dwell/recurrence 在内部计算），此调用无需改动。本 Step 为核对，不改代码。

- [ ] **Step 2: 验证探针路由回归 — 跑既有集成测试 + 新单测**

```bash
cd stranger-air-sensor-api
./.venv/bin/python -m pytest tests/ -q
```

Expected:
  - Exit code: 0
  - Output contains: "passed"
  - Output does NOT contain: "Error"

- [ ] **Step 3: 提交**
Run: `git commit --allow-empty -m "chore(api): verify probe upload route compatibility with stranger detection v3"`

（注：本 Task 为核对性任务，若无代码改动则用 `--allow-empty` 留痕；若核对中发现需调整，则正常提交实际改动。）

---

### Task 4: 传感器心跳端点 + 健康状态列表 + 能力清单端点 + 集成测试

**Depends on:** Task 1
**Files:**
- Modify: `stranger-air-sensor-api/src/sensor/wifi_sensor.py:41-47,290-340`（上报心跳与 capabilities）
- Modify: `stranger-air-sensor-api/src/api/sensor_routes.py:35`（新增 `/api/sensor/heartbeat` 端点）
- Modify: `stranger-air-sensor-api/src/api/sensor_mgmt_routes.py:16-98`（list_sensors 增加健康/能力字段；新增 `/api/sensors/capabilities` 端点）
- Create: `stranger-air-sensor-api/tests/integration/test_sensor_health.py`

- [ ] **Step 1: 修改 wifi_sensor 上报能力清单与心跳 — 在 upload_data 后追加心跳上报**

文件: `stranger-air-sensor-api/src/sensor/wifi_sensor.py:41-47`（在 SENSOR_ID 旁新增配置）

替换 `SENSOR_ID` 行附近：

```python
# stranger-air-sensor-api/src/sensor/wifi_sensor.py:41-47（替换 SENSOR_ID 行并新增两行）
SENSOR_ID = os.environ.get("SENSOR_ID", "default")
# 该传感器上报的能力标签（供管理页展示探测系统所需能力是否就绪）
SENSOR_CAPABILITIES = os.environ.get("SENSOR_CAPABILITIES", "wifi_monitor")
SENSOR_VERSION = os.environ.get("SENSOR_VERSION", "1.0.0")
```

在 `stranger-air-sensor-api/src/sensor/wifi_sensor.py` 的 `upload_data` 函数之后新增 `send_heartbeat` 函数（约第 341 行后，`main` 函数之前）：

```python
def send_heartbeat():
    """向 API 上报心跳与能力，供传感器管理页判定在线/能力就绪。"""
    try:
        requests.post(
            f"{API_BASE_URL}/api/sensor/heartbeat",
            json={
                "sensor_id": SENSOR_ID,
                "capabilities": SENSOR_CAPABILITIES.split(","),
                "version": SENSOR_VERSION,
            },
            timeout=5,
        )
    except requests.RequestException as e:
        logger.debug(f"Heartbeat failed: {e}")
```

在 `main` 的循环中（约第 374 行 `upload_data()` 之后）追加心跳调用：

```python
# stranger-air-sensor-api/src/sensor/wifi_sensor.py:374-375（在 upload_data() 之后追加）
            upload_data()
            send_heartbeat()
```

- [ ] **Step 2: 新增心跳端点 /api/sensor/heartbeat — upsert 传感器能力/心跳/版本**

在 `stranger-air-sensor-api/src/api/sensor_routes.py` 的 `register_sensor_routes` 函数内、`upload_probes` 路由之后（约第 232 行 `finally: session.close()` 之后）新增端点：

```python
    @app.route('/api/sensor/heartbeat', methods=['POST'])
    def sensor_heartbeat():
        """传感器心跳：upsert 能力/版本/心跳时间。未注册则自动注册。"""
        data = request.get_json()
        if not data or 'sensor_id' not in data:
            return jsonify({'error': 'Missing sensor_id'}), 400

        import json as _json
        sensor_id = data['sensor_id']
        caps = data.get('capabilities', [])
        version = data.get('version')

        session = next(get_session())
        try:
            sensor = session.query(Sensor).filter(Sensor.sensor_id == sensor_id).first()
            if sensor:
                sensor.last_heartbeat_at = datetime.now()
                sensor.version = version or sensor.version
                if caps:
                    sensor.capabilities = _json.dumps(caps)
            else:
                sensor = Sensor(
                    sensor_id=sensor_id,
                    capabilities=_json.dumps(caps),
                    version=version,
                    last_heartbeat_at=datetime.now(),
                    is_active=True,
                )
                session.add(sensor)
            session.commit()
            return jsonify({'ok': True, 'sensor_id': sensor_id})
        except Exception as e:
            session.rollback()
            logger.error(f"Heartbeat failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
```

同步在该文件 import 区（第 15 行 `from src.models import ...`）补 `Sensor`：

```python
# stranger-air-sensor-api/src/api/sensor_routes.py:15（替换该 import 行）
from src.models import Device, Wifi, BeaconPackage, DeviceWifi, DeviceCluster, SignalReading, Sensor
```

- [ ] **Step 3: 扩展 list_sensors 返回健康状态与能力 + 新增 /api/sensors/capabilities 能力清单端点**
文件: `stranger-air-sensor-api/src/api/sensor_mgmt_routes.py:16-98`（在文件顶部补 import，重写 list_sensors 并追加端点）

替换文件顶部 import 区（第 4-11 行）：

```python
# stranger-air-sensor-api/src/api/sensor_mgmt_routes.py:4-11（替换 import 区）
import json
import logging
from datetime import datetime, timedelta

from flask import jsonify, request
from sqlalchemy import desc

from src.db.device_database import get_session
from src.models import Sensor
```

替换 `list_sensors` 函数（第 17-34 行）：

```python
    @app.route('/api/sensors', methods=['GET'])
    def list_sensors():
        """List all registered sensors with health status derived from heartbeat."""
        now = datetime.now()
        session = next(get_session())
        try:
            sensors = session.query(Sensor).order_by(desc(Sensor.update_time)).all()
            result = []
            for s in sensors:
                # 健康判定：依据 last_heartbeat_at 与 heartbeat_timeout_sec
                health = "offline"
                if s.last_heartbeat_at:
                    timeout = s.heartbeat_timeout_sec or 120
                    if (now - s.last_heartbeat_at).total_seconds() <= timeout:
                        health = "active"
                    else:
                        health = "stale"
                elif s.is_active:
                    health = "unknown"
                try:
                    caps = json.loads(s.capabilities) if s.capabilities else []
                except (TypeError, ValueError):
                    caps = []
                result.append({
                    'id': s.id,
                    'sensor_id': s.sensor_id,
                    'name': s.name,
                    'pos_x': s.pos_x,
                    'pos_y': s.pos_y,
                    'is_active': s.is_active,
                    'capabilities': caps,
                    'version': s.version,
                    'last_heartbeat_at': s.last_heartbeat_at.isoformat() if s.last_heartbeat_at else None,
                    'heartbeat_timeout_sec': s.heartbeat_timeout_sec,
                    'health': health,
                    'create_time': s.create_time.isoformat() if s.create_time else None,
                    'update_time': s.update_time.isoformat() if s.update_time else None,
                })
            return jsonify(result)
        finally:
            session.close()
```

在 `delete_sensor` 端点之后（约第 98 行 `finally: session.close()` 之后、函数末尾）新增能力清单端点：

```python
    @app.route('/api/sensors/capabilities', methods=['GET'])
    def list_required_capabilities():
        """探测系统所需的传感器能力清单，及每个能力已就绪的传感器数。"""
        # 探测系统覆盖三类信号：WiFi 监听 / BLE 扫描 / 蜂窝
        REQUIRED = [
            {"key": "wifi_monitor", "label": "WiFi 监听（monitor mode）",
             "desc": "采集 802.11 Beacon/Probe，识别设备与陌生人"},
            {"key": "ble_scan", "label": "BLE 扫描",
             "desc": "采集蓝牙广播，识别 BLE 设备"},
            {"key": "cellular", "label": "蜂窝基站扫描",
             "desc": "采集 GSM/UMTS/LTE 基站，识别邻近蜂窝"},
        ]
        session = next(get_session())
        try:
            sensors = session.query(Sensor).all()
            ready = {key: [] for key in [r["key"] for r in REQUIRED]}
            for s in sensors:
                try:
                    caps = json.loads(s.capabilities) if s.capabilities else []
                except (TypeError, ValueError):
                    caps = []
                for cap in caps:
                    if cap in ready:
                        ready[cap].append(s.sensor_id)
            return jsonify([{
                "key": r["key"], "label": r["label"], "desc": r["desc"],
                "ready_count": len(ready[r["key"]]),
                "ready_sensors": ready[r["key"]],
            } for r in REQUIRED])
        finally:
            session.close()
```

- [ ] **Step 4: 创建传感器健康集成测试 — 覆盖心跳 upsert、健康状态、能力清单**

```python
# stranger-air-sensor-api/tests/integration/test_sensor_health.py
# -*- coding: utf-8 -*-
"""传感器心跳 / 健康状态 / 能力清单端点集成测试。"""
from datetime import datetime, timedelta

from src.models import Sensor


def _patch_session(monkeypatch, sqlite_session):
    from src.api import sensor_mgmt_routes, sensor_routes
    monkeypatch.setattr(sensor_mgmt_routes, "get_session", sqlite_session)
    monkeypatch.setattr(sensor_routes, "get_session", sqlite_session)


def test_heartbeat_creates_sensor_and_lists_active(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    res = client.post("/api/sensor/heartbeat", json={
        "sensor_id": "node-1",
        "capabilities": ["wifi_monitor"],
        "version": "1.0.0",
    })
    assert res.status_code == 200
    # 列表应显示 active + 能力
    lst = client.get("/api/sensors").get_json()
    assert any(s["sensor_id"] == "node-1" and s["health"] == "active"
               and "wifi_monitor" in s["capabilities"] for s in lst)


def test_heartbeat_updates_existing(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    client.post("/api/sensor/heartbeat", json={"sensor_id": "n", "capabilities": ["ble_scan"]})
    client.post("/api/sensor/heartbeat", json={"sensor_id": "n", "capabilities": ["wifi_monitor", "cellular"]})
    lst = client.get("/api/sensors").get_json()
    s = next(x for x in lst if x["sensor_id"] == "n")
    assert set(s["capabilities"]) == {"wifi_monitor", "cellular"}


def test_stale_health_when_heartbeat_old(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    client.post("/api/sensor/heartbeat", json={"sensor_id": "old", "capabilities": ["wifi_monitor"]})
    # 手动把心跳拨回 1 小时前
    gen = sqlite_session()
    sess = next(gen)
    try:
        row = sess.query(Sensor).filter(Sensor.sensor_id == "old").first()
        row.last_heartbeat_at = datetime.now() - timedelta(hours=1)
        sess.commit()
    finally:
        sess.close()
    lst = client.get("/api/sensors").get_json()
    s = next(x for x in lst if x["sensor_id"] == "old")
    assert s["health"] == "stale"


def test_capabilities_endpoint_reports_ready_count(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    client.post("/api/sensor/heartbeat", json={"sensor_id": "a", "capabilities": ["wifi_monitor"]})
    client.post("/api/sensor/heartbeat", json={"sensor_id": "b", "capabilities": ["wifi_monitor", "ble_scan"]})
    caps = client.get("/api/sensors/capabilities").get_json()
    by_key = {c["key"]: c for c in caps}
    assert by_key["wifi_monitor"]["ready_count"] == 2
    assert by_key["ble_scan"]["ready_count"] == 1
    assert by_key["cellular"]["ready_count"] == 0
```

- [ ] **Step 5: 验证心跳端点 + 健康列表 + 能力清单集成测试**

```bash
cd stranger-air-sensor-api
./.venv/bin/python -m pytest tests/integration/test_sensor_health.py -q
```

Expected:
  - Exit code: 0
  - Output contains: "4 passed"
  - Output does NOT contain: "FAIL"

- [ ] **Step 6: 提交**
Run: `git add stranger-air-sensor-api/src/sensor/wifi_sensor.py stranger-air-sensor-api/src/api/sensor_routes.py stranger-air-sensor-api/src/api/sensor_mgmt_routes.py stranger-air-sensor-api/tests/integration/test_sensor_health.py && git commit -m "feat(api): add sensor heartbeat, health status and capability manifest endpoints"`

---

### Task 5: 前端类型与 API client 扩展

**Depends on:** Task 4
**Files:**
- Modify: `stranger-air-sensor-web/src/types/index.ts:171-180`
- Modify: `stranger-air-sensor-web/src/api/client.ts:69-73`

- [ ] **Step 1: 扩展 Sensor 类型与新增能力清单类型**
文件: `stranger-air-sensor-web/src/types/index.ts:171-180`（替换 Sensor 接口并追加 Capability 接口）

```typescript
// 替换 stranger-air-sensor-web/src/types/index.ts:171-180 的 Sensor 接口
export interface Sensor {
  id: number;
  sensor_id: string;
  name: string | null;
  pos_x: number | null;
  pos_y: number | null;
  is_active: boolean;
  capabilities: string[];
  version: string | null;
  last_heartbeat_at: string | null;
  heartbeat_timeout_sec: number;
  health: 'active' | 'stale' | 'offline' | 'unknown';
  create_time: string | null;
  update_time: string | null;
}

/** 探测系统所需的传感器能力清单条目 */
export interface SensorCapability {
  key: string;
  label: string;
  desc: string;
  ready_count: number;
  ready_sensors: string[];
}
```

- [ ] **Step 2: 在 api client 增加 heartbeat 与 sensorCapabilities 方法**
文件: `stranger-air-sensor-web/src/api/client.ts:69-73`（替换 Sensors 区块）

```typescript
  // Sensors
  sensors: () => fetchJSON<Sensor[]>('/api/sensors'),
  sensorCapabilities: () => fetchJSON<SensorCapability[]>('/api/sensors/capabilities'),
  registerSensor: (data: { sensor_id: string; name?: string; pos_x?: number; pos_y?: number }) =>
    postJSON<Sensor>('/api/sensors', data),
  deleteSensor: (id: number) =>
    postJSON<{ deleted: boolean }>(`/api/sensors/${id}`),
```

同步修改该文件第 1 行 import，把 `Sensor` 之后追加 `SensorCapability`：

```typescript
// stranger-air-sensor-web/src/api/client.ts:1（替换该 import 行）
import type { Device, Wifi, BeaconPackage, Association, Stats, TimelineEvent, DeviceDetail, BLEDevice, DeviceCluster, DeviceClusterDetail, RadarDevice, CellTower, Sensor, SensorCapability, Analytics, StrangerAlert } from '../types';
```

- [ ] **Step 3: 验证前端类型编译通过**

```bash
cd stranger-air-sensor-web
npm run build 2>&1 | tail -20
```

Expected:
  - Exit code: 0
  - Output does NOT contain: "error TS"

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-web/src/types/index.ts stranger-air-sensor-web/src/api/client.ts && git commit -m "feat(web): extend Sensor type and api client with capabilities/heartbeat"`

---

### Task 6: 传感器管理页面 + 系统管理菜单

**Depends on:** Task 5
**Files:**
- Create: `stranger-air-sensor-web/src/pages/SensorManagement.tsx`
- Modify: `stranger-air-sensor-web/src/App.tsx:2-12,41-49,56-64`

- [ ] **Step 1: 创建传感器管理页面 — 能力清单 + 已注册传感器健康/能力/位置表**

```tsx
// stranger-air-sensor-web/src/pages/SensorManagement.tsx
import { Table, Tag, Card, Row, Col, Statistic, Button, Tooltip, message, Space, Badge, Empty } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState, useCallback } from 'react';
import { ApiOutlined, CheckCircleOutlined, ClockCircleOutlined, EnvironmentOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import type { Sensor, SensorCapability } from '../types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

const HEALTH_COLOR: Record<Sensor['health'], string> = {
  active: 'green',
  stale: 'orange',
  offline: 'red',
  unknown: 'default',
};
const HEALTH_LABEL: Record<Sensor['health'], string> = {
  active: '在线',
  stale: '超时',
  offline: '离线',
  unknown: '未知',
};

export default function SensorManagementPage() {
  const [sensors, setSensors] = useState<Sensor[]>([]);
  const [caps, setCaps] = useState<SensorCapability[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchAll = useCallback(() => {
    Promise.all([api.sensors(), api.sensorCapabilities()])
      .then(([s, c]) => { setSensors(s); setCaps(c); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchAll();
    const timer = setInterval(fetchAll, 10000);
    return () => clearInterval(timer);
  }, [fetchAll]);

  const handleDelete = useCallback(async (id: number) => {
    try {
      await api.deleteSensor(id);
      message.success('已删除传感器');
      fetchAll();
    } catch {
      message.error('删除失败');
    }
  }, [fetchAll]);

  const activeCount = sensors.filter(s => s.health === 'active').length;
  const readyCaps = caps.filter(c => c.ready_count > 0).length;

  const columns: ColumnsType<Sensor> = [
    {
      title: '传感器 ID', dataIndex: 'sensor_id', key: 'sensor_id', width: 150,
      render: (id: string) => (
        <span style={{ fontFamily: 'var(--cyber-mono)', fontSize: 12, color: 'var(--cyber-primary)' }}>{id}</span>
      ),
    },
    {
      title: '名称', dataIndex: 'name', key: 'name', width: 120,
      render: (n: string | null) => n || <span style={{ color: 'var(--cyber-text-dim)' }}>-</span>,
    },
    {
      title: '健康状态', dataIndex: 'health', key: 'health', width: 90,
      render: (h: Sensor['health']) => (
        <Tag color={HEALTH_COLOR[h]} style={{ fontSize: 11 }}>{HEALTH_LABEL[h]}</Tag>
      ),
    },
    {
      title: '能力', dataIndex: 'capabilities', key: 'capabilities',
      render: (capsArr: string[]) => (
        <Space size={4} wrap>
          {capsArr.length ? capsArr.map(c => (
            <Tag key={c} color="geekblue" style={{ fontSize: 10 }}>{c}</Tag>
          )) : <span style={{ color: 'var(--cyber-text-dim)' }}>-</span>}
        </Space>
      ),
    },
    {
      title: '版本', dataIndex: 'version', key: 'version', width: 80,
      render: (v: string | null) => v
        ? <span style={{ fontSize: 11, fontFamily: 'var(--cyber-mono)', color: 'var(--cyber-text-dim)' }}>{v}</span>
        : '-',
    },
    {
      title: '最近心跳', dataIndex: 'last_heartbeat_at', key: 'last_heartbeat_at', width: 110,
      render: (t: string | null) => t
        ? <span style={{ fontSize: 11, color: 'var(--cyber-text-dim)' }}>{dayjs(t).fromNow()}</span>
        : <span style={{ color: 'var(--cyber-text-dim)' }}>-</span>,
    },
    {
      title: '位置', key: 'pos', width: 120,
      render: (_, r) => (r.pos_x != null && r.pos_y != null)
        ? <span style={{ fontSize: 11, fontFamily: 'var(--cyber-mono)' }}><EnvironmentOutlined /> {r.pos_x}, {r.pos_y}</span>
        : <span style={{ color: 'var(--cyber-text-dim)' }}>-</span>,
    },
    {
      title: '', key: 'action', width: 70,
      render: (_, r) => (
        <Button type="link" size="small" danger onClick={() => handleDelete(r.id)}>删除</Button>
      ),
    },
  ];

  return (
    <div style={{ padding: '24px 28px' }}>
      <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
        <ApiOutlined style={{ color: 'var(--cyber-primary)', fontSize: 22 }} />
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--cyber-text)' }}>传感器管理</h2>
          <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            探测系统所需能力清单与已注册传感器的就绪状态
          </span>
        </div>
      </div>

      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic title="已注册传感器" value={sensors.length}
              prefix={<ApiOutlined />}
              valueStyle={{ color: 'var(--cyber-primary)', fontSize: 22, fontFamily: 'var(--cyber-mono)' }} />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic title="在线" value={activeCount}
              prefix={<CheckCircleOutlined />}
              valueStyle={{ color: activeCount > 0 ? '#52c41a' : '#fa8c16', fontSize: 22, fontFamily: 'var(--cyber-mono)' }} />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic title="能力就绪" value={`${readyCaps}/${caps.length}`}
              prefix={<ThunderboltOutlined />}
              valueStyle={{ color: readyCaps === caps.length ? '#52c41a' : '#fa8c16', fontSize: 22, fontFamily: 'var(--cyber-mono)' }} />
          </Card>
        </Col>
      </Row>

      <Card size="small" title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>探测系统所需能力 / REQUIRED CAPABILITIES</span>}
        style={{ marginBottom: 16 }}>
        {caps.length === 0 ? <Empty description="暂无能力清单" /> : (
          <Table<SensorCapability>
            rowKey="key"
            dataSource={caps}
            pagination={false}
            size="small"
            columns={[
              { title: '能力', dataIndex: 'label', key: 'label' },
              { title: '说明', dataIndex: 'desc', key: 'desc' },
              {
                title: '状态', key: 'ready', width: 100,
                render: (_, c) => c.ready_count > 0
                  ? <Badge status="success" text={`就绪 (${c.ready_count})`} />
                  : <Badge status="error" text="未就绪" />,
              },
              {
                title: '就绪传感器', key: 'sensors', width: 200,
                render: (_, c) => c.ready_sensors.length
                  ? <span style={{ fontFamily: 'var(--cyber-mono)', fontSize: 11 }}>{c.ready_sensors.join(', ')}</span>
                  : <span style={{ color: 'var(--cyber-text-dim)' }}>-</span>,
              },
            ]}
          />
        )}
      </Card>

      <Table
        dataSource={sensors}
        columns={columns}
        rowKey="id"
        loading={loading}
        pagination={{ pageSize: 15, size: 'small', showTotal: (t) => `共 ${t} 个传感器` }}
        size="small"
        locale={{ emptyText: <Empty description="尚未有传感器注册心跳" /> }}
      />
    </div>
  );
}
```

- [ ] **Step 2: 在 App.tsx 新增菜单项与路由 — 系统管理 → 传感器管理**
文件: `stranger-air-sensor-web/src/App.tsx:2`（替换 icon import 行）

```typescript
// 替换 stranger-air-sensor-web/src/App.tsx:2
import { DashboardOutlined, RadarChartOutlined, FieldTimeOutlined, LaptopOutlined, ApiOutlined, GlobalOutlined, WarningOutlined, SettingOutlined } from '@ant-design/icons';
```

文件: `stranger-air-sensor-web/src/App.tsx:11`（在 `import Alerts from './pages/Alerts';` 之后追加）

```typescript
// stranger-air-sensor-web/src/App.tsx:11 之后追加
import SensorManagement from './pages/SensorManagement';
```

文件: `stranger-air-sensor-web/src/App.tsx:19-22`（在 selectedKey 三元链末尾追加 /sensors 分支）

```typescript
// 替换 stranger-air-sensor-web/src/App.tsx:19-22
  const selectedKey = location.pathname.startsWith('/devices') ? '/devices' :
                      location.pathname.startsWith('/ble') ? '/ble' :
                      location.pathname.startsWith('/alerts') ? '/alerts' :
                      location.pathname.startsWith('/sensors') ? '/sensors' :
                      location.pathname;
```

文件: `stranger-air-sensor-web/src/App.tsx:48-49`（在 cellular 菜单项之后追加两项，用 SubMenu 分组）

```typescript
// 替换 stranger-air-sensor-web/src/App.tsx:48-49 的 cellular/timeline 两项
            { key: '/cellular', icon: <GlobalOutlined />, label: '蜂窝基站' },
            { key: '/timeline', icon: <FieldTimeOutlined />, label: '时间线' },
            { type: 'divider' as const },
            { key: 'sysmgmt', icon: <SettingOutlined />, label: '系统管理', children: [
              { key: '/sensors', icon: <ApiOutlined />, label: '传感器管理' },
            ] },
```

文件: `stranger-air-sensor-web/src/App.tsx:62-64`（在 cellular Route 之后追加 sensors Route）

```typescript
// 替换 stranger-air-sensor-web/src/App.tsx:62-64 的 cellular/timeline Route
            <Route path="/cellular" element={<CellTowers />} />
            <Route path="/timeline" element={<Timeline />} />
            <Route path="/sensors" element={<SensorManagement />} />
```

- [ ] **Step 3: 验证前端构建通过**

```bash
cd stranger-air-sensor-web
npm run build 2>&1 | tail -20
```

Expected:
  - Exit code: 0
  - Output contains: "built in" 或 "✓"
  - Output does NOT contain: "error TS" or "Failed"

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-web/src/pages/SensorManagement.tsx stranger-air-sensor-web/src/App.tsx && git commit -m "feat(web): add sensor management page under system admin menu"`

---

## 全量回归验证（执行完所有 Task 后）

- [ ] **API 全量测试**

```bash
cd stranger-air-sensor-api
./.venv/bin/python -m pytest -q
```

Expected:
  - Exit code: 0
  - Output contains: "passed"
  - Output does NOT contain: "FAIL" or "Error"

- [ ] **前端构建**

```bash
cd stranger-air-sensor-web
npm run build
```

Expected:
  - Exit code: 0

- [ ] **迁移确认**

```bash
cd stranger-air-sensor-api
./.venv/bin/alembic current
```

Expected: 输出 "012 (head)"
