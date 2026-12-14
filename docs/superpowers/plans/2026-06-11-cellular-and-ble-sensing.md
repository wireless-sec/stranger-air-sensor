# 蜂窝网络感知可行性分析 + BLE 感知补充计划

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 在现有 WiFi 陌生人检测系统上扩展无线感知能力。分析蜂窝网络感知的可行性，并实现 BLE (蓝牙低功耗) 设备感知作为最实用的补充检测手段。BLE 能检测手机、手表、耳机、手环等移动设备，与 WiFi 感知互补，提高陌生人检测覆盖率。

**Architecture:** BLE Adapter (hci0) → Python BLE Sensor (bleak 扫描) → HTTP POST to Flask API (/api/sensor/ble) → PostgreSQL upsert (BLEDevice) + Redis pub/sub → WebSocket push to Frontend → BLE 设备列表页 + 仪表盘集成。

**Tech Stack:** Python 3.12, bleak 3.0 (BLE 扫描库), Flask 3.0, SQLAlchemy 2.0, PostgreSQL, Redis 7, React 19, Ant Design 5, TypeScript 5

**硬件验证结果 (2026-06-11):**

| 设备 | 型号 | 接口 | BLE 扫描 | 混杂模式 | 状态 |
|------|------|------|---------|---------|------|
| Intel Wireless-AC 9260 | 8087:0025 | hci0 (USB) | ✅ bleak 可用 | ❌ 不支持 | ✅ 已验证 |
| AICSemi AIC 8800D80 | a69c:8d81 | hci1 (USB) | ❌ 无法初始化 | ❌ 不支持 | ⚠️ 驱动缺失 |

**实际 BLE 扫描测试 (hci0, 15秒):**
```
Found 5 BLE devices:
  70:90:0E:3C:B2:E4 | RSSI: -86 dBm | Name: N/A
  7C:5A:E8:68:31:03 | RSSI: -89 dBm | Name: N/A
  64:B0:E8:4B:1E:64 | RSSI: -92 dBm | Name: HUAWEI WATCH GT 5-E64
  84:46:93:48:61:1F | RSSI: -92 dBm | Name: Mijia Scale S400 611F
  5C:24:1F:0B:EA:DC | RSSI: -93 dBm | Name: U-BWHEADB
```

**关于混杂模式 (Promiscuous Mode):**

标准蓝牙适配器（包括 Intel AC9260）**不支持真正的混杂模式/原始帧捕获**。
它们只能扫描 BLE 广播包（Advertising Packets），无法嗅探已建立的 BLE 连接或数据通道。
对于陌生人检测来说，**标准 BLE 广播扫描完全足够**：
- ✅ 可获取 MAC 地址、设备名称、信号强度、服务 UUID
- ✅ 可识别设备类型（手表、耳机、手环、手机等）
- ✅ 可检测 MAC 随机化
- ❌ 无法捕获 BLE 连接数据（但陌生人检测不需要这个）

如需真正的混杂模式抓包能力，需要额外硬件：
- **nRF52840 Dongle** (~$10-15) — Nordic Semiconductor，可刷 nRF Sniffer 固件
- **Ubertooth One** (~$120) — 专业蓝牙嗅探器

**Risks:**
- Intel AC9260 不支持混杂模式，但标准 BLE 广播扫描对陌生人检测足够 → 缓解：已验证 bleak 扫描在本机正常工作
- BLE MAC 也存在随机化 → 缓解：复用 WiFi 的 is_random_mac 检测逻辑（locally administered bit）
- hcitool lescan 在本机报 I/O error（bluetoothd 占用适配器）→ 缓解：使用 bleak（通过 D-Bus 与 bluetoothd 通信）替代 hcitool
- 蜂窝能量检测（Task 5）为可选任务，需要 HackRF SDR 硬件 → 缓解：标记为可选，不影响主流程

---

## Part 1: 当前仓库能力总结

### 已实现能力

| 子系统 | 能力 | 关键文件 |
|--------|------|---------|
| **WiFi 传感器** | RT3070 monitor mode 抓包, Scapy 解析 Beacon/Probe, channel hopping (1/6/11) | `src/sensor/wifi_sensor.py` |
| **API 后端** | Flask REST API, PostgreSQL, Redis pub/sub, WebSocket 实时推送 | `src/api/` |
| **设备管理** | 设备 CRUD, 陌生人/已知设备标记, 批量标记, mark-all-known | `src/api/routes.py` |
| **MAC 随机化检测** | 检测 locally administered bit, is_random_mac 字段 | `src/models/device.py` |
| **陌生人检测** | 新设备自动告警, 实时 WebSocket 通知 | `src/api/sensor_routes.py` |
| **前端仪表盘** | React + Ant Design 赛博朋克主题, 统计卡片, 设备列表, 时间线, 设备详情 | `stranger-air-sensor-web/` |
| **基础设施** | Docker + K8s 部署, Alembic 数据库迁移 | `k8s/`, `alembic/` |

### 数据模型 (Migration 003)

```
devices:      id, mac_address, is_known, is_random_mac, create_time, update_time
wifis:        id, ssid, last_active_time, create_time
beacon_packages: id, ssid, bssid, capabilities, timestamp, beacon_interval, signal_strength, channel
device_wifi:  id, device_id, wifi_id, create_time
```

---

## Part 2: 蜂窝网络感知可行性分析

### 结论：技术上可行，但法律风险极高，对陌生人检测价值有限

| 维度 | WiFi (已实现) | 蜂窝网络感知 |
|------|--------------|------------|
| **合法性** | ✅ ISM 公共频段, 管理帧合法监听 | ⚠️ 18 U.S.C. §2511 (Wiretap Act) + 47 U.S.C. §605 禁止未经授权截获蜂窝通信 |
| **设备识别** | ✅ MAC 地址 (即使随机化也可聚类) | ❌ 4G/5G 加密 IMSI/SUPI (5G 用 SUCI 加密 SUPI) |
| **硬件成本** | ✅ $20-50 WiFi 适配器 | ❌ $300+ (HackRF) ~ $1000+ (USRP) |
| **实现复杂度** | ✅ Python Scapy, 标准工具 | ❌ SDR + GNU Radio/srsRAN, 需要信号处理知识 |
| **信息丰富度** | ✅ MAC, SSID, 信号强度, OUI | ⚠️ 仅能做能量检测（不解码）或非法解码 |
| **陌生人检测价值** | ✅ 高 — 可识别+聚类+追踪 | ❌ 低 — 只能知道"附近有蜂窝设备" |

### 蜂窝感知的三种方案

**方案 A：纯能量检测（不解码）— 法律灰色地带**
- 监听蜂窝上行频段的 RF 能量
- 不解码任何协议，只检测能量脉冲
- 可以统计"附近有多少活跃蜂窝设备"
- **无法区分设备身份，对陌生人检测帮助有限**
- 硬件：HackRF One (~$300)
- 软件：GNU Radio 能量检测 flowgraph

**方案 B：被动解码 LTE 信令 — 几乎肯定违法**
- 解码 LTE 下行信号获取 Cell ID、信号强度
- 解码上行获取 TMSI（临时标识）
- 在美国 18 U.S.C. §2511 和 47 U.S.C. §605 下，即使被动解码蜂窝信令也属于非法截获
- **不推荐用于生产系统**

**方案 C：IMSI/TMSI 检测 — 违法且 5G 不可行**
- 2G (GSM): IMSI 明文传输，技术上可行，但 2G 已关闭
- 4G (LTE): IMSI 仅初始 attach 时发送，通常使用 TMSI
- 5G NR: SUPI 被加密为 SUCI，被动检测不可能
- **技术上逐渐不可行，且法律上违法**

### 推荐替代方案：BLE 感知

**BLE 是蜂窝网络的最佳替代** — 同样能检测移动设备（手机、手表、耳机等），且：

| 维度 | BLE 感知 | 蜂窝网络感知 |
|------|---------|------------|
| **合法性** | ✅ BLE 广播帧公开, 2.4GHz ISM 频段 | ⚠️ 法律风险 |
| **设备检测种类** | ✅ 手机、手表、耳机、手环、车载 | ⚠️ 仅能量检测 |
| **硬件成本** | ✅ $10-20 蓝牙适配器 或树莓派内置 | ❌ $300-1000 SDR |
| **信息丰富度** | ✅ MAC, 设备类型, 名称, 信号强度 | ❌ 几乎无 |
| **实现复杂度** | ✅ 低 (Python bleak) | ❌ 高 (SDR + 信号处理) |
| **隐私友好** | ✅ MAC 随机化已普及, 用户可控 | ❌ 隐私敏感 |

---

## Part 3: BLE 感知实现计划

---

### Task 1: 新增 BLEDevice 数据模型 + Migration

**Depends on:** None
**Files:**
- Create: `stranger-air-sensor-api/src/models/ble_device.py`
- Modify: `stranger-air-sensor-api/src/models/__init__.py:1-9`
- Create: `stranger-air-sensor-api/alembic/versions/004_add_ble_devices.py`

- [ ] **Step 1: 创建 BLEDevice 模型 — 存储 BLE 设备扫描记录**

```python
# stranger-air-sensor-api/src/models/ble_device.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""BLEDevice — 通过 BLE 扫描检测到的蓝牙设备。"""
from typing import Optional

from sqlalchemy import Integer, String, Boolean
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class BLEDevice(Base, TimestampMixin):
    """通过 BLE 扫描发现的蓝牙设备。"""
    __tablename__ = "ble_devices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    mac_address: Mapped[str] = mapped_column(String(17), unique=True, nullable=False, index=True)
    # 设备名称（来自 BLE广播，可能为空）
    name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    # BLE 设备类型（来自广播数据）
    device_type: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    # 是否为已知设备
    is_known: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # 是否为随机 MAC（BLE 也使用随机 MAC）
    is_random_mac: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # 最近一次信号强度 (dBm)
    last_signal_strength: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
```

- [ ] **Step 2: 更新 models/__init__.py — 导出 BLEDevice**
文件: `stranger-air-sensor-api/src/models/__init__.py:1-9`（替换整个文件）

```python
# stranger-air-sensor-api/src/models/__init__.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from src.models.base import Base, TimestampMixin
from src.models.beacon_package import BeaconPackage
from src.models.ble_device import BLEDevice
from src.models.device import Device
from src.models.device_wifi import DeviceWifi
from src.models.wifi import Wifi

__all__ = ["Base", "TimestampMixin", "BeaconPackage", "BLEDevice", "Device", "DeviceWifi", "Wifi"]
```

- [ ] **Step 3: 创建 Alembic Migration 004 — ble_devices 表**

```python
# stranger-air-sensor-api/alembic/versions/004_add_ble_devices.py
"""add ble_devices table

Revision ID: 004
Revises: 003
Create Date: 2026-06-11
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '004'
down_revision: Union[str, None] = '003'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'ble_devices',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('mac_address', sa.String(17), unique=True, nullable=False),
        sa.Column('name', sa.String(200), nullable=True),
        sa.Column('device_type', sa.String(50), nullable=True),
        sa.Column('is_known', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('is_random_mac', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('last_signal_strength', sa.Integer(), nullable=True),
        sa.Column('create_time', sa.DateTime(), server_default=sa.func.now()),
        sa.Column('update_time', sa.DateTime(), server_default=sa.func.now()),
    )
    op.create_index('ix_ble_devices_mac_address', 'ble_devices', ['mac_address'])


def downgrade() -> None:
    op.drop_index('ix_ble_devices_mac_address', table_name='ble_devices')
    op.drop_table('ble_devices')
```

- [ ] **Step 4: 运行 Migration**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. alembic upgrade head`
Expected:
  - Exit code: 0
  - Output contains: "Running upgrade" and "004"

- [ ] **Step 5: 验证 BLEDevice 模型可导入**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "from src.models import BLEDevice; print('BLEDevice OK, table:', BLEDevice.__tablename__)"`
Expected:
  - Exit code: 0
  - Output contains: "BLEDevice OK, table: ble_devices"

- [ ] **Step 6: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/models/ble_device.py stranger-air-sensor-api/src/models/__init__.py stranger-air-sensor-api/alembic/versions/004_add_ble_devices.py && git commit -m "feat(api): add BLEDevice model and migration for BLE device sensing"`

---

### Task 2: BLE API 端点 — 数据接入 + 查询 + 管理

**Depends on:** Task 1
**Files:**
- Create: `stranger-air-sensor-api/src/api/ble_routes.py`
- Modify: `stranger-air-sensor-api/src/api/app.py:1-20`
- Modify: `stranger-air-sensor-api/src/api/routes.py:326-340`
- Modify: `stranger-air-sensor-api/requirements.txt`

- [ ] **Step 1: 添加 bleak 依赖到 requirements.txt**
文件: `stranger-air-sensor-api/requirements.txt`（替换整个文件）

```text
flask==3.0.3
sqlalchemy==2.0.30
psycopg2-binary==2.9.9
alembic==1.13.1
python-dotenv==1.0.1
scapy==2.5.0
redis==5.0.7
flask-cors==4.0.1
flask-socketio==5.3.6
requests==2.32.3
bleak==0.22.3
```

- [ ] **Step 2: 创建 BLE 路由 — 接收扫描数据 + 查询 BLE 设备**

```python
# stranger-air-sensor-api/src/api/ble_routes.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""BLE device routes — data ingestion, listing, and management."""

import json
import logging
from datetime import datetime

import redis
from flask import jsonify, request
from sqlalchemy import desc, func

from src.config import REDIS_URL
from src.db.device_database import get_session
from src.models import BLEDevice

logger = logging.getLogger(__name__)
redis_client = redis.from_url(REDIS_URL)


def _is_random_mac(mac_address: str) -> bool:
    """检测 BLE MAC 是否为随机地址（locally administered bit）。"""
    try:
        first_octet = int(mac_address.split(':')[0], 16)
        # Bit 1 of first octet = locally administered
        return bool(first_octet & 0x02)
    except (ValueError, IndexError):
        return False


def register_ble_routes(app):
    @app.route('/api/sensor/ble', methods=['POST'])
    def upload_ble():
        """批量上传 BLE 扫描数据。"""
        data = request.get_json()
        if not data or 'devices' not in data:
            return jsonify({'error': 'Missing devices field'}), 400

        session = next(get_session())
        try:
            processed = 0
            new_devices = []
            for d in data['devices']:
                mac_address = d.get('mac_address')
                if not mac_address:
                    continue

                name = d.get('name')
                device_type = d.get('device_type')
                signal = d.get('signal_strength')
                is_random = _is_random_mac(mac_address)

                device = session.query(BLEDevice).filter(
                    BLEDevice.mac_address == mac_address
                ).first()
                if device:
                    device.update_time = datetime.now()
                    if name:
                        device.name = name
                    if device_type:
                        device.device_type = device_type
                    if signal is not None:
                        device.last_signal_strength = signal
                else:
                    is_new = True
                    device = BLEDevice(
                        mac_address=mac_address,
                        name=name,
                        device_type=device_type,
                        is_random_mac=is_random,
                        last_signal_strength=signal,
                    )
                    session.add(device)
                    new_devices.append({
                        'mac_address': mac_address,
                        'name': name,
                        'device_type': device_type,
                        'signal_strength': signal,
                        'is_random_mac': is_random,
                    })

                # Redis publish for real-time updates
                try:
                    redis_client.publish('ble_devices', json.dumps({
                        'mac_address': mac_address,
                        'name': name,
                        'device_type': device_type,
                        'signal_strength': signal,
                        'is_random_mac': is_random,
                        'is_new': mac_address in [nd['mac_address'] for nd in new_devices],
                    }))
                except Exception as e:
                    logger.warning(f"Redis BLE publish failed: {e}")

                processed += 1

            session.commit()

            # Send stranger alerts for new BLE devices
            for nd in new_devices:
                try:
                    redis_client.publish('stranger_alerts', json.dumps({
                        'mac_address': nd['mac_address'],
                        'name': nd['name'],
                        'device_type': nd['device_type'],
                        'signal_strength': nd['signal_strength'],
                        'is_random_mac': nd['is_random_mac'],
                        'alert_level': 'medium' if nd['is_random_mac'] else 'high',
                        'message': f'🦷新 BLE 设备: {nd["name"] or nd["mac_address"]}',
                        'source': 'ble',
                        'timestamp': datetime.now().isoformat(),
                    }))
                except Exception as e:
                    logger.warning(f"BLE stranger alert failed: {e}")

            return jsonify({'processed': processed, 'new': len(new_devices)})
        except Exception as e:
            session.rollback()
            logger.error(f"Upload BLE failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/ble/devices', methods=['GET'])
    def list_ble_devices():
        """列出所有 BLE 设备，支持过滤。"""
        limit = request.args.get('limit', 50, type=int)
        filter_type = request.args.get('filter', 'all')
        session = next(get_session())
        try:
            query = session.query(BLEDevice).order_by(desc(BLEDevice.update_time))
            if filter_type == 'strangers':
                query = query.filter(BLEDevice.is_known == False)
            elif filter_type == 'known':
                query = query.filter(BLEDevice.is_known == True)
            elif filter_type == 'random_mac':
                query = query.filter(BLEDevice.is_random_mac == True)
            devices = query.limit(limit).all()

            result = []
            for d in devices:
                first_seen = d.create_time
                last_seen = d.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                is_online = (last_seen and duration < 3600)
                result.append({
                    'id': d.id,
                    'mac_address': d.mac_address,
                    'name': d.name,
                    'device_type': d.device_type,
                    'is_known': d.is_known,
                    'is_random_mac': d.is_random_mac,
                    'last_signal_strength': d.last_signal_strength,
                    'is_online': is_online,
                    'duration_seconds': duration,
                    'first_seen': first_seen.isoformat() if first_seen else None,
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'create_time': d.create_time.isoformat() if d.create_time else None,
                    'update_time': d.update_time.isoformat() if d.update_time else None,
                })
            return jsonify(result)
        finally:
            session.close()

    @app.route('/api/ble/devices/<int:device_id>/mark-known', methods=['POST'])
    def mark_ble_device_known(device_id):
        """标记 BLE 设备为已知。"""
        session = next(get_session())
        try:
            d = session.query(BLEDevice).get(device_id)
            if not d:
                return jsonify({'error': 'BLE device not found'}), 404
            d.is_known = True
            session.commit()
            return jsonify({'id': d.id, 'mac_address': d.mac_address, 'is_known': True})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/ble/devices/mark-all-known', methods=['POST'])
    def mark_all_ble_known():
        """标记所有 BLE 设备为已知（基线快照）。"""
        session = next(get_session())
        try:
            updated = session.query(BLEDevice).filter(
                BLEDevice.is_known == False
            ).update({BLEDevice.is_known: True}, synchronize_session='fetch')
            session.commit()
            return jsonify({'updated': updated})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
```

- [ ] **Step 3: 注册 BLE 路由到 Flask app**
文件: `stranger-air-sensor-api/src/api/app.py:1-20`（替换整个文件）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from flask import Flask
from flask_cors import CORS
from flask_socketio import SocketIO

from src.api.ble_routes import register_ble_routes
from src.api.routes import register_routes
from src.api.sensor_routes import register_sensor_routes
from src.api.ws import register_socketio

app = Flask(__name__)
CORS(app, resources={r"/api/*": {"origins": "*"}})
socketio = SocketIO(app, cors_allowed_origins="*", async_mode="threading")

register_routes(app)
register_sensor_routes(app)
register_ble_routes(app)
register_socketio(socketio)

if __name__ == '__main__':
    socketio.run(app, debug=True, host='0.0.0.0', port=48297, allow_unsafe_werkzeug=True)
```

- [ ] **Step 4: 更新 stats 端点 — 添加 BLE 统计**
文件: `stranger-air-sensor-api/src/api/routes.py:10-11`（替换 import 行）

```python
from src.models import Device, Wifi, BeaconPackage, DeviceWifi, BLEDevice
```

文件: `stranger-air-sensor-api/src/api/routes.py:326-340`（替换 stats 函数）

```python
    @app.route('/api/stats', methods=['GET'])
    def stats():
        session = next(get_session())
        try:
            return jsonify({
                'device_count': session.query(func.count(Device.id)).scalar(),
                'known_count': session.query(func.count(Device.id)).filter(Device.is_known == True).scalar(),
                'stranger_count': session.query(func.count(Device.id)).filter(Device.is_known == False).scalar(),
                'random_mac_count': session.query(func.count(Device.id)).filter(Device.is_random_mac == True).scalar(),
                'wifi_count': session.query(func.count(Wifi.id)).scalar(),
                'beacon_count': session.query(func.count(BeaconPackage.id)).scalar(),
                'association_count': session.query(func.count(DeviceWifi.id)).scalar(),
                'ble_device_count': session.query(func.count(BLEDevice.id)).scalar(),
                'ble_stranger_count': session.query(func.count(BLEDevice.id)).filter(BLEDevice.is_known == False).scalar(),
            })
        finally:
            session.close()
```

- [ ] **Step 5: 安装 bleak 依赖**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && pip install bleak==0.22.3 2>&1 | tail -3`
Expected:
  - Exit code: 0
  - Output does NOT contain: "ERR!" or "error"

- [ ] **Step 6: 验证 BLE 路由可导入**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "from src.api.ble_routes import register_ble_routes; print('BLE routes OK')"`
Expected:
  - Exit code: 0
  - Output contains: "BLE routes OK"

- [ ] **Step 7: 验证所有 API 路由注册正常**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "from src.api.app import app; ble_routes = [r.rule for r in app.url_map.iter_rules() if 'ble' in r.rule]; print('BLE routes:', ble_routes)"`
Expected:
  - Exit code: 0
  - Output contains: "/api/sensor/ble" and "/api/ble/devices"

- [ ] **Step 8: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/api/ble_routes.py stranger-air-sensor-api/src/api/app.py stranger-air-sensor-api/src/api/routes.py stranger-air-sensor-api/requirements.txt && git commit -m "feat(api): add BLE device sensing endpoints — upload, list, mark-known, stats"`

---

### Task 3: BLE 传感器脚本

**Depends on:** Task 2
**Files:**
- Create: `stranger-air-sensor-api/src/sensor/ble_sensor.py`

- [ ] **Step 1: 创建 BLE 传感器脚本 — 使用 bleak 扫描 BLE 广播**

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
BLE Sensor — Scans for Bluetooth Low Energy devices in the vicinity
and uploads discovered devices to the stranger-air-sensor API.

Usage:
    sudo python3 src/sensor/ble_sensor.py

Environment variables:
    SENSOR_API_URL       — API server base URL (default: http://localhost:48297)
    BLE_SCAN_TIMEOUT     — seconds per scan cycle (default: 10)
    BLE_SCAN_INTERVAL    — seconds between scans (default: 5)
    BLE_LOG_LEVEL        — logging level (default: INFO)
"""

import json
import logging
import os
import sys
import threading
from datetime import datetime
from typing import Dict, List, Optional

import requests

try:
    from bleak import BleakScanner
    HAS_BLEAK = True
except ImportError:
    HAS_BLEAK = False

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
API_BASE_URL = os.environ.get("SENSOR_API_URL", "http://localhost:48297")
SCAN_TIMEOUT = int(os.environ.get("BLE_SCAN_TIMEOUT", "10"))
SCAN_INTERVAL = int(os.environ.get("BLE_SCAN_INTERVAL", "5"))
LOG_LEVEL = os.environ.get("BLE_LOG_LEVEL", "INFO")

logging.basicConfig(
    level=getattr(logging, LOG_LEVEL, logging.INFO),
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Device buffer (thread-safe)
# ---------------------------------------------------------------------------
_device_buffer: List[Dict] = []
_buffer_lock = threading.Lock()


# ---------------------------------------------------------------------------
# BLE scanning with bleak
# ---------------------------------------------------------------------------
async def _scan_with_bleak() -> List[Dict]:
    """使用 bleak 进行 BLE 扫描，返回设备列表。"""
    devices = []
    discovered = await BleakScanner.discover(timeout=SCAN_TIMEOUT, return_adv=True)

    for address, (device, adv_data) in discovered.items():
        # Extract device information
        name = adv_data.local_name or device.name or None
        signal = adv_data.rssi

        # Determine device type from service UUIDs
        device_type = None
        if adv_data.service_uuids:
            # Map common service UUIDs to human-readable types
            uuid_map = {
                "0000180f-0000-1000-8000-00805f9b34fb": "Battery",
                "0000180a-0000-1000-8000-00805f9b34fb": "Device Info",
                "0000180d-0000-1000-8000-00805f9b34fb": "Heart Rate",
                "00001810-0000-1000-8000-00805f9b34fb": "Blood Pressure",
                "00001816-0000-1000-8000-00805f9b34fb": "Cycling",
                "0000180c-0000-1000-8000-00805f9b34fb": "Running",
                "0000fe9f-0000-1000-8000-00805f9b34fb": "Fitness Tracker",
                "0000fd6f-0000-1000-8000-00805f9b34fb": "Exposure Notification",
                "0000fd3a-0000-1000-8000-00805f9b34fb": "Phone",
                "0000fe2c-0000-1000-8000-00805f9b34fb": "Earbuds",
                "0000fe27-0000-1000-8000-00805f9b34fb": "Watch",
            }
            for uuid in adv_data.service_uuids:
                uuid_lower = uuid.lower()
                if uuid_lower in uuid_map:
                    device_type = uuid_map[uuid_lower]
                    break
            if not device_type and adv_data.service_uuids:
                device_type = "BLE Device"

        devices.append({
            "mac_address": address,
            "name": name,
            "device_type": device_type,
            "signal_strength": signal,
        })

    return devices


def scan_with_hcitool() -> List[Dict]:
    """Fallback: 使用 hcitool 进行 BLE 扫描（兼容不支持 bleak 的环境）。"""
    import subprocess

    devices = []
    try:
        result = subprocess.run(
            ["sudo", "hcitool", "lescan", "--duplicates"],
            capture_output=True, text=True, timeout=SCAN_TIMEOUT,
        )
        # hcitool lescan output format: "AA:BB:CC:DD:EE:FF Device Name"
        seen = set()
        for line in result.stdout.strip().split("\n"):
            line = line.strip()
            if not line or "LE Scan" in line:
                continue
            parts = line.split(None, 1)
            if len(parts) >= 1 and ":" in parts[0]:
                mac = parts[0].upper()
                name = parts[1] if len(parts) > 1 else None
                if mac not in seen and len(mac) == 17:
                    seen.add(mac)
                    devices.append({
                        "mac_address": mac,
                        "name": name,
                        "device_type": None,
                        "signal_strength": None,
                    })
    except (subprocess.TimeoutExpired, FileNotFoundError) as e:
        logger.warning(f"hcitool scan failed: {e}")

    return devices


# ---------------------------------------------------------------------------
# API upload
# ---------------------------------------------------------------------------
def upload_data():
    """Upload buffered BLE device data to the API server."""
    global _device_buffer

    with _buffer_lock:
        devices = _device_buffer[:]
        _device_buffer = []

    if not devices:
        return

    # Deduplicate by MAC, keeping latest
    seen = {}
    for d in devices:
        seen[d["mac_address"]] = d
    devices = list(seen.values())

    try:
        resp = requests.post(
            f"{API_BASE_URL}/api/sensor/ble",
            json={"devices": devices},
            timeout=15,
        )
        if resp.status_code == 200:
            result = resp.json()
            logger.info(f"Uploaded {result.get('processed', 0)} BLE devices ({result.get('new', 0)} new)")
        else:
            logger.warning(f"BLE upload failed: {resp.status_code}")
            with _buffer_lock:
                _device_buffer.extend(devices)
    except requests.RequestException as e:
        logger.warning(f"BLE upload error: {e}")
        with _buffer_lock:
            _device_buffer.extend(devices)


# ---------------------------------------------------------------------------
# Main loop
# ---------------------------------------------------------------------------
def main():
    logger.info("=== BLE Sensor Starting ===")
    logger.info(f"API: {API_BASE_URL}")
    logger.info(f"Scan timeout: {SCAN_TIMEOUT}s, interval: {SCAN_INTERVAL}s")

    if not HAS_BLEAK:
        logger.warning("bleak not installed, falling back to hcitool")

    try:
        while True:
            devices = []

            if HAS_BLEAK:
                import asyncio
                try:
                    devices = asyncio.run(_scan_with_bleak())
                except Exception as e:
                    logger.error(f"bleak scan error: {e}")
            else:
                devices = scan_with_hcitool()

            if devices:
                with _buffer_lock:
                    _device_buffer.extend(devices)
                logger.debug(f"Buffered {len(devices)} BLE devices")
            else:
                logger.debug("No BLE devices found this scan")

            upload_data()

            import time
            time.sleep(SCAN_INTERVAL)

    except KeyboardInterrupt:
        logger.info("Interrupted, shutting down...")
    finally:
        upload_data()

    logger.info("=== BLE Sensor Stopped ===")


if __name__ == "__main__":
    main()
```

- [ ] **Step 2: 验证 BLE sensor 脚本语法正确**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python3 -c "import ast; ast.parse(open('src/sensor/ble_sensor.py').read()); print('Syntax OK')"`
Expected:
  - Exit code: 0
  - Output contains: "Syntax OK"

- [ ] **Step 3: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/sensor/ble_sensor.py && git commit -m "feat(sensor): add BLE sensor script with bleak scanning and hcitool fallback"`

---

### Task 4: 前端 — BLE 设备列表页 + 仪表盘集成

**Depends on:** Task 2
**Files:**
- Modify: `stranger-air-sensor-web/src/types/index.ts`
- Modify: `stranger-air-sensor-web/src/api/client.ts`
- Create: `stranger-air-sensor-web/src/pages/BLEDevices.tsx`
- Modify: `stranger-air-sensor-web/src/App.tsx`
- Modify: `stranger-air-sensor-web/src/components/StatsCards.tsx`

- [ ] **Step 1: 扩展前端类型定义 — 添加 BLE 相关类型**
文件: `stranger-air-sensor-web/src/types/index.ts:40-48`（替换 Stats 接口并追加新类型）

```typescript
export interface Stats {
  device_count: number;
  known_count: number;
  stranger_count: number;
  random_mac_count: number;
  wifi_count: number;
  beacon_count: number;
  association_count: number;
  ble_device_count: number;
  ble_stranger_count: number;
}

export interface BLEDevice {
  id: number;
  mac_address: string;
  name: string | null;
  device_type: string | null;
  is_known: boolean;
  is_random_mac: boolean;
  last_signal_strength: number | null;
  is_online: boolean;
  duration_seconds: number;
  first_seen: string | null;
  last_seen: string | null;
  create_time: string | null;
  update_time: string | null;
}
```

- [ ] **Step 2: 更新 API client — 添加 BLE API 调用**
文件: `stranger-air-sensor-web/src/api/client.ts:1`（替换 import 行）

```typescript
import type { Device, Wifi, BeaconPackage, Association, Stats, TimelineEvent, DeviceDetail, BLEDevice } from '../types';
```

在 `stranger-air-sensor-web/src/api/client.ts` 的 `api` 对象末尾（`markAllKnown` 之后）追加：

```typescript

  // BLE Devices
  bleDevices: (limit = 50, filter = 'all') =>
    fetchJSON<BLEDevice[]>(`/api/ble/devices?limit=${limit}&filter=${filter}`),
  markBLEKnown: (id: number) =>
    postJSON<{ id: number; mac_address: string; is_known: boolean }>(`/api/ble/devices/${id}/mark-known`),
  markAllBLEKnown: () =>
    postJSON<{ updated: number }>('/api/ble/devices/mark-all-known'),
```

- [ ] **Step 3: 创建 BLE 设备列表页面**

```tsx
// stranger-air-sensor-web/src/pages/BLEDevices.tsx
import { useEffect, useMemo, useState } from 'react';
import { Table, Tag, Button, Space, Segmented, notification, Typography } from 'antd';
import { BluetoothOutlined, CheckCircleOutlined, UserOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import type { BLEDevice } from '../types';

const { Text } = Typography;

type FilterMode = 'all' | 'strangers' | 'known' | 'random_mac';

export default function BLEDevices() {
  const [devices, setDevices] = useState<BLEDevice[]>([]);
  const [filter, setFilter] = useState<FilterMode>('all');
  const [loading, setLoading] = useState(true);

  const loadDevices = async () => {
    try {
      const data = await api.bleDevices(200, filter);
      setDevices(data);
    } catch (e) {
      console.error('Failed to load BLE devices:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    loadDevices();
    const interval = setInterval(loadDevices, 10000);
    return () => clearInterval(interval);
  }, [filter]);

  const strangers = useMemo(() => devices.filter(d => !d.is_known), [devices]);
  const known = useMemo(() => devices.filter(d => d.is_known), [devices]);
  const randomMac = useMemo(() => devices.filter(d => d.is_random_mac), [devices]);

  const filtered = useMemo(() => {
    let list = devices;
    if (filter === 'strangers') list = strangers;
    if (filter === 'known') list = known;
    if (filter === 'random_mac') list = randomMac;
    return list;
  }, [devices, filter, strangers, known, randomMac]);

  const handleMarkKnown = async (id: number) => {
    try {
      await api.markBLEKnown(id);
      notification.success({ message: '已标记为已知设备' });
      loadDevices();
    } catch (e) {
      notification.error({ message: '操作失败' });
    }
  };

  const handleMarkAllKnown = async () => {
    try {
      const result = await api.markAllBLEKnown();
      notification.success({ message: `已将 ${result.updated} 个 BLE 设备标记为已知` });
      loadDevices();
    } catch (e) {
      notification.error({ message: '操作失败' });
    }
  };

  const columns = [
    {
      title: 'MAC 地址',
      dataIndex: 'mac_address',
      key: 'mac_address',
      render: (mac: string) => (
        <Text code style={{ color: 'var(--cyber-primary)', fontFamily: 'var(--cyber-mono)', fontSize: 12 }}>{mac}</Text>
      ),
    },
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (name: string | null) => name ? <Text style={{ color: 'var(--cyber-text)' }}>{name}</Text> : <Text type="secondary">未知</Text>,
    },
    {
      title: '类型',
      dataIndex: 'device_type',
      key: 'device_type',
      render: (type: string | null) => type ? <Tag color="blue">{type}</Tag> : <Tag>未知</Tag>,
    },
    {
      title: '信号',
      dataIndex: 'last_signal_strength',
      key: 'signal',
      render: (signal: number | null) => signal ? (
        <Text style={{ color: signal > -50 ? '#52c41a' : signal > -70 ? '#faad14' : '#ff4d4f', fontSize: 12 }}>
          {signal} dBm
        </Text>
      ) : <Text type="secondary">-</Text>,
    },
    {
      title: '身份',
      key: 'identity',
      render: (_: unknown, record: BLEDevice) => (
        <Space>
          {record.is_known ? (
            <Tag icon={<CheckCircleOutlined />} color="success">已知</Tag>
          ) : (
            <Tag icon={<UserOutlined />} color="warning">陌生人</Tag>
          )}
          {record.is_random_mac && <Tag color="purple">随机MAC</Tag>}
        </Space>
      ),
    },
    {
      title: '状态',
      key: 'status',
      render: (_: unknown, record: BLEDevice) => (
        record.is_online ? <Tag color="green">在线</Tag> : <Tag>离线</Tag>
      ),
    },
    {
      title: '操作',
      key: 'action',
      render: (_: unknown, record: BLEDevice) => !record.is_known ? (
        <Button size="small" type="link" onClick={() => handleMarkKnown(record.id)}>标记已知</Button>
      ) : null,
    },
  ];

  return (
    <div style={{ padding: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <Space>
          <BluetoothOutlined style={{ fontSize: 20, color: 'var(--cyber-primary)' }} />
          <h2 style={{ margin: 0, color: 'var(--cyber-text)' }}>BLE 蓝牙设备</h2>
        </Space>
        <Space>
          <Segmented
            value={filter}
            onChange={(v) => setFilter(v as FilterMode)}
            options={[
              { label: `全部 (${devices.length})`, value: 'all' },
              { label: `陌生人 (${strangers.length})`, value: 'strangers' },
              { label: `已知 (${known.length})`, value: 'known' },
              { label: `随机MAC (${randomMac.length})`, value: 'random_mac' },
            ]}
          />
          <Button onClick={handleMarkAllKnown} size="small">
            全部标为已知
          </Button>
        </Space>
      </div>

      <Table
        dataSource={filtered}
        columns={columns}
        rowKey="id"
        loading={loading}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        size="small"
        style={{ background: 'transparent' }}
      />
    </div>
  );
}
```

- [ ] **Step 4: 更新 App.tsx — 添加 BLE 设备页面路由**
文件: `stranger-air-sensor-web/src/App.tsx`（替换整个文件）

```tsx
import { ConfigProvider, theme, Layout, Menu } from 'antd';
import { DashboardOutlined, RadarChartOutlined, FieldTimeOutlined, LaptopOutlined, BluetoothOutlined } from '@ant-design/icons';
import { BrowserRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import Dashboard from './pages/Dashboard';
import Timeline from './pages/Timeline';
import Devices from './pages/Devices';
import DeviceDetail from './pages/DeviceDetail';
import BLEDevices from './pages/BLEDevices';
import './styles/theme.css';

const { Sider, Content } = Layout;

function AppLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const selectedKey = location.pathname.startsWith('/devices') ? '/devices' :
                      location.pathname.startsWith('/ble') ? '/ble' :
                      location.pathname;

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider
        width={180}
        breakpoint="lg"
        collapsedWidth={0}
        style={{ overflow: 'auto', height: '100vh', position: 'fixed', left: 0, top: 0, bottom: 0 }}
      >
        <div style={{ padding: '20px 16px 16px', display: 'flex', alignItems: 'center', gap: 10, borderBottom: '1px solid var(--cyber-border)' }}>
          <RadarChartOutlined style={{ color: 'var(--cyber-primary)', fontSize: 22 }} />
          <span style={{ color: 'var(--cyber-primary)', fontSize: 15, fontWeight: 700, fontFamily: 'var(--cyber-mono)', letterSpacing: 1 }}>
            SAS
          </span>
        </div>
        <Menu
          mode="inline"
          selectedKeys={[selectedKey]}
          items={[
            { key: '/', icon: <DashboardOutlined />, label: '仪表盘' },
            { key: '/devices', icon: <LaptopOutlined />, label: 'WiFi 设备' },
            { key: '/ble', icon: <BluetoothOutlined />, label: 'BLE 设备' },
            { key: '/timeline', icon: <FieldTimeOutlined />, label: '时间线' },
          ]}
          onClick={({ key }) => navigate(key)}
          style={{ marginTop: 8 }}
        />
      </Sider>
      <Layout style={{ marginLeft: 180, transition: 'margin-left 0.2s' }}>
        <Content style={{ overflow: 'auto', height: '100vh' }}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/devices" element={<Devices />} />
            <Route path="/devices/:id" element={<DeviceDetail />} />
            <Route path="/ble" element={<BLEDevices />} />
            <Route path="/timeline" element={<Timeline />} />
          </Routes>
        </Content>
      </Layout>
    </Layout>
  );
}

export default function App() {
  return (
    <ConfigProvider theme={{ algorithm: theme.defaultAlgorithm }}>
      <BrowserRouter>
        <AppLayout />
      </BrowserRouter>
    </ConfigProvider>
  );
}
```

- [ ] **Step 5: 更新 StatsCards — 添加 BLE 统计卡片**

先读取现有 StatsCards 确认当前结构：

文件: `stranger-air-sensor-web/src/components/StatsCards.tsx`（在 cards 数组中添加 BLE 卡片）

在 cards 数组末尾、`wifi_count` 之后添加：

```typescript
  { key: 'ble_device_count' as const, label: 'BLE 设备', icon: BluetoothOutlined, color: '#1890ff' },
```

同时在文件顶部的 icon import 中添加 `BluetoothOutlined`。

- [ ] **Step 6: TypeScript 编译验证**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx tsc --noEmit`
Expected:
  - Exit code: 0
  - No output (clean compile)

- [ ] **Step 7: Vite build 验证**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx vite build 2>&1 | tail -5`
Expected:
  - Exit code: 0
  - Output contains: "built in"

- [ ] **Step 8: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-web/src/types/index.ts stranger-air-sensor-web/src/api/client.ts stranger-air-sensor-web/src/pages/BLEDevices.tsx stranger-air-sensor-web/src/App.tsx stranger-air-sensor-web/src/components/StatsCards.tsx && git commit -m "feat(web): add BLE device list page, stats card, and navigation integration"`

---

### Task 5 (可选): 蜂窝网络能量检测传感器

**Depends on:** Task 2
**Files:**
- Create: `stranger-air-sensor-api/src/sensor/cellular_energy_sensor.py`
- Create: `stranger-air-sensor-api/src/models/cellular_presence.py`
- Create: `stranger-air-sensor-api/alembic/versions/005_add_cellular_presence.py`

> ⚠️ **此任务为可选**，需要 HackRF One 或类似 SDR 硬件。
> 仅进行纯上行链路能量检测（不解码任何蜂窝协议）。
> 法律风险：处于灰色地带，建议部署前咨询法律顾问。

- [ ] **Step 1: 创建 CellularPresence 模型 — 记录蜂窝能量检测结果**

```python
# stranger-air-sensor-api/src/models/cellular_presence.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""CellularPresence — 蜂窝频段能量检测记录（纯能量检测，不解码协议）。"""
from typing import Optional

from sqlalchemy import Integer, String, Float
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class CellularPresence(Base, TimestampMixin):
    """蜂窝频段能量检测结果 — 记录某频段在某时刻的 RF 能量水平。"""
    __tablename__ = "cellular_presences"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    # 检测频段（如 "LTE_B4_UL", "LTE_B13_UL"）
    band: Mapped[str] = mapped_column(String(30), nullable=False, index=True)
    # 中心频率 (MHz)
    center_freq_mhz: Mapped[float] = mapped_column(Float, nullable=False)
    # 检测到的能量等级 (dBm)
    energy_dbm: Mapped[float] = mapped_column(Float, nullable=False)
    # 检测带宽 (MHz)
    bandwidth_mhz: Mapped[float] = mapped_column(Float, nullable=True)
    # 估计活跃设备数（基于能量脉冲计数）
    estimated_devices: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
```

- [ ] **Step 2: 创建蜂窝能量检测传感器脚本**

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Cellular Energy Sensor — 被动检测蜂窝上行频段 RF 能量。
仅检测能量水平，不解码任何蜂窝协议。

Requirements:
    - HackRF One 或兼容 SDR
    - pyhackrf 或 SoapySDR + HackRF driver

Usage:
    sudo python3 src/sensor/cellular_energy_sensor.py

⚠️ 法律警告：此脚本仅检测 RF 能量水平，不解码任何蜂窝通信内容。
    在某些司法管辖区，即使是被动的蜂窝频段监听也可能受到限制。
    使用前请咨询当地法律顾问。
"""

import json
import logging
import math
import os
import sys
import time
from datetime import datetime
from typing import Dict, List, Optional

import requests

try:
    from SoapySDR import Device, SOAPY_SDR_RX, SOAPY_SDR_CF32
    HAS_SDR = True
except ImportError:
    HAS_SDR = False

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
API_BASE_URL = os.environ.get("SENSOR_API_URL", "http://localhost:48297")
LOG_LEVEL = os.environ.get("CELLULAR_LOG_LEVEL", "INFO")
SAMPLE_RATE = int(os.environ.get("CELLULAR_SAMPLE_RATE", "10000000"))  # 10 MHz
ENERGY_THRESHOLD_DBM = float(os.environ.get("CELLULAR_ENERGY_THRESHOLD", "-80"))

logging.basicConfig(
    level=getattr(logging, LOG_LEVEL, logging.INFO),
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# LTE Uplink bands to monitor (device → tower transmissions)
# These are the bands where phones transmit, allowing proximity detection.
# ---------------------------------------------------------------------------
LTE_UPLINK_BANDS = [
    {"name": "LTE_B12_UL", "center_freq_mhz": 702.5, "bandwidth_mhz": 10},
    {"name": "LTE_B13_UL", "center_freq_mhz": 782.0, "bandwidth_mhz": 10},
    {"name": "LTE_B4_UL",  "center_freq_mhz": 1732.5, "bandwidth_mhz": 20},
    {"name": "LTE_B2_UL",  "center_freq_mhz": 1882.5, "bandwidth_mhz": 20},
    {"name": "LTE_B66_UL", "center_freq_mhz": 1745.0, "bandwidth_mhz": 20},
    {"name": "LTE_B41_UL", "center_freq_mhz": 2593.0, "bandwidth_mhz": 20},
]


def measure_energy_numpy(samples) -> float:
    """计算 IQ 样本的能量等级 (dBm)。"""
    import numpy as np
    power = np.mean(np.abs(samples) ** 2)
    if power <= 0:
        return -120.0
    dbm = 10 * math.log10(power) + 30  # 简化计算
    return dbm


def estimate_devices(energy_dbm: float, band: Dict) -> Optional[int]:
    """基于能量等级粗略估计活跃设备数（非常粗略的估算）。"""
    if energy_dbm < ENERGY_THRESHOLD_DBM:
        return 0
    # 非常粗略：每 5dB 增量大约对应一个额外的活跃设备
    above_threshold = energy_dbm - ENERGY_THRESHOLD_DBM
    return max(1, int(above_threshold / 5))


def scan_band(sdr, band: Dict, num_samples: int = 65536) -> Optional[Dict]:
    """扫描一个频段，返回能量检测结果。"""
    if not HAS_SDR:
        return None

    try:
        import numpy as np

        freq_hz = int(band["center_freq_mhz"] * 1e6)
        sdr.setFrequency(SOAPY_SDR_RX, 0, freq_hz)
        sdr.setSampleRate(SOAPY_SDR_RX, 0, SAMPLE_RATE)
        sdr.setGain(SOAPY_SDR_RX, 0, 30)  # Adjust gain as needed

        stream = sdr.setupStream(SOAPY_SDR_RX, SOAPY_SDR_CF32)
        sdr.activateStream(stream)

        samples = np.zeros(num_samples, dtype=np.complex64)
        sr = sdr.readStream(stream, [samples], num_samples)

        sdr.deactivateStream(stream)
        sdr.closeStream(stream)

        if sr.ret < num_samples // 2:
            logger.warning(f"Insufficient samples for {band['name']}: got {sr.ret}")
            return None

        energy = measure_energy_numpy(samples)
        est = estimate_devices(energy, band)

        return {
            "band": band["name"],
            "center_freq_mhz": band["center_freq_mhz"],
            "energy_dbm": round(energy, 1),
            "bandwidth_mhz": band["bandwidth_mhz"],
            "estimated_devices": est,
        }
    except Exception as e:
        logger.error(f"Failed to scan {band['name']}: {e}")
        return None


def upload_results(results: List[Dict]):
    """上传能量检测结果到 API。"""
    if not results:
        return
    try:
        resp = requests.post(
            f"{API_BASE_URL}/api/sensor/cellular",
            json={"measurements": results},
            timeout=10,
        )
        if resp.status_code == 200:
            logger.info(f"Uploaded {len(results)} cellular energy measurements")
        else:
            logger.warning(f"Cellular upload failed: {resp.status_code}")
    except requests.RequestException as e:
        logger.warning(f"Cellular upload error: {e}")


def main():
    logger.info("=== Cellular Energy Sensor Starting ===")
    logger.info("⚠️  WARNING: Only measuring RF energy levels. No protocol decoding.")

    if not HAS_SDR:
        logger.error("SoapySDR not installed. Cannot use SDR hardware.")
        logger.error("Install with: pip install SoapySDR")
        logger.error("Skipping SDR scan — running in simulation mode for testing.")
        # Simulation mode: report fixed energy for testing
        while True:
            results = []
            for band in LTE_UPLINK_BANDS:
                results.append({
                    "band": band["name"],
                    "center_freq_mhz": band["center_freq_mhz"],
                    "energy_dbm": -95.0,
                    "bandwidth_mhz": band["bandwidth_mhz"],
                    "estimated_devices": 0,
                })
            upload_results(results)
            logger.info(f"Simulation: {len(results)} bands measured")
            time.sleep(60)

    try:
        sdr = Device("driver=hackrf")
        logger.info(f"SDR device opened: {sdr.getHardwareInfo()}")
    except Exception as e:
        logger.error(f"Failed to open SDR device: {e}")
        sys.exit(1)

    try:
        while True:
            results = []
            for band in LTE_UPLINK_BANDS:
                result = scan_band(sdr, band)
                if result:
                    results.append(result)
                    est = result.get("estimated_devices", 0)
                    if est > 0:
                        logger.info(
                            f"  {band['name']}: {result['energy_dbm']:.1f} dBm "
                            f"(~{est} device(s))"
                        )

            upload_results(results)
            time.sleep(30)  # Scan every 30 seconds

    except KeyboardInterrupt:
        logger.info("Interrupted, shutting down...")
    finally:
        logger.info("=== Cellular Energy Sensor Stopped ===")


if __name__ == "__main__":
    main()
```

- [ ] **Step 3: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/models/cellular_presence.py stranger-air-sensor-api/src/sensor/cellular_energy_sensor.py && git commit -m "feat(sensor): add optional cellular energy detection sensor (SDR-based, no protocol decoding)"`
