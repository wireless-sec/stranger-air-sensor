# WiFi Sensor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 实现 WiFi 数据采集传感器和 API 数据接入管道，打通从 802.11 帧捕获 → API 存储 → 前端展示的完整数据链路。利用本机 RT3070 USB WiFi 适配器（phy1, wlx146b9c027114）在 monitor mode 下抓包，捕获 Beacon 帧和 Probe Request 帧，解析后批量上传至 Flask API。

**Architecture:** WiFi Adapter (RT3070, monitor mode, channel hopping 1/6/11) → Python Sensor Process (Scapy sniff + parse) → HTTP POST to Flask API (/api/sensor/beacons, /api/sensor/probes) → PostgreSQL upsert (Device, Wifi, BeaconPackage, DeviceWifi) + Redis pub/sub → WebSocket push to Frontend。RT3070 当前状态 DOWN，专用于抓包，不影响现有网络连接（wlp4s0 Intel AC9260 为主网卡）。

**Tech Stack:** Python 3.9, Scapy 2.5.0, Flask 3.0, SQLAlchemy 2.0, PostgreSQL, Redis 7, Linux wireless tools (iw, ip)

**Risks:**
- Task 1 修改 BeaconPackage model 并新增 Alembic migration → 缓解：新增字段均为 nullable，不影响已有数据
- Task 3 需要 sudo 权限设置 monitor mode → 缓解：sensor 脚本以 sudo 运行，atexit 自动清理 monitor 接口
- Scapy RadioTap 解析可能在某些驱动上不完整 → 缓解：signal_strength/channel 为可选字段，解析失败时为 None
- RT3070 仅支持 2.4GHz (channels 1-14)，无法检测纯 5GHz 设备 → 缓解：MVP 可接受，后续可添加 5GHz 适配器
- API 未运行时 sensor 上传失败 → 缓解：sensor 会 re-buffer 失败的数据，下次重试

---

### Task 1: Extend BeaconPackage model with signal_strength and channel

**Depends on:** None
**Files:**
- Modify: `stranger-air-sensor-api/src/models/beacon_package.py`
- Create: `stranger-air-sensor-api/alembic/versions/002_add_beacon_signal_channel.py`

- [ ] **Step 1: 修改 BeaconPackage 模型 — 添加 signal_strength 和 channel 字段**
文件: `stranger-air-sensor-api/src/models/beacon_package.py`（替换整个文件）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from datetime import datetime
from typing import Optional

from sqlalchemy import Integer, String, BigInteger, func
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class BeaconPackage(Base, TimestampMixin):
    """抓取到的 Beacon 帧"""
    __tablename__ = "beacon_packages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ssid: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    bssid: Mapped[str] = mapped_column(String(17), nullable=False, index=True)
    capabilities: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    timestamp: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    beacon_interval: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    signal_strength: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    channel: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
```

- [ ] **Step 2: 创建 Alembic 迁移脚本 — 添加 signal_strength 和 channel 列**

```python
# stranger-air-sensor-api/alembic/versions/002_add_beacon_signal_channel.py
"""add signal_strength and channel to beacon_packages

Revision ID: 002
Revises: 001
Create Date: 2026-06-09
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '002'
down_revision: Union[str, None] = '001'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('beacon_packages', sa.Column('signal_strength', sa.Integer(), nullable=True))
    op.add_column('beacon_packages', sa.Column('channel', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('beacon_packages', 'channel')
    op.drop_column('beacon_packages', 'signal_strength')
```

- [ ] **Step 3: 运行数据库迁移**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && alembic upgrade head`
Expected:
  - Exit code: 0
  - Output contains: "Running upgrade" and "002"

- [ ] **Step 4: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/models/beacon_package.py stranger-air-sensor-api/alembic/versions/002_add_beacon_signal_channel.py && git commit -m "feat(api): add signal_strength and channel fields to BeaconPackage model"`

---

### Task 2: Add sensor data ingestion API endpoints

**Depends on:** Task 1
**Files:**
- Create: `stranger-air-sensor-api/src/api/sensor_routes.py`
- Modify: `stranger-air-sensor-api/src/api/app.py:4-12`
- Modify: `stranger-air-sensor-api/requirements.txt`

- [ ] **Step 1: 创建 sensor 数据上传路由 — 接收 Beacon 和 Probe Request 批量数据**
文件: `stranger-air-sensor-api/src/api/sensor_routes.py`（新建）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Sensor data ingestion routes — receives captured WiFi frames from sensors."""

import json
import logging
from datetime import datetime

import redis
from flask import jsonify, request
from sqlalchemy import desc

from src.config import REDIS_URL
from src.db.device_database import get_session
from src.models import Device, Wifi, BeaconPackage, DeviceWifi

logger = logging.getLogger(__name__)
redis_client = redis.from_url(REDIS_URL)


def register_sensor_routes(app):
    @app.route('/api/sensor/beacons', methods=['POST'])
    def upload_beacons():
        """批量上传 Beacon 帧，同时更新 wifis 表"""
        data = request.get_json()
        if not data or 'beacons' not in data:
            return jsonify({'error': 'Missing beacons field'}), 400

        session = next(get_session())
        try:
            processed = 0
            for b in data['beacons']:
                ssid = b.get('ssid')
                bssid = b.get('bssid')
                if not bssid:
                    continue

                bp = BeaconPackage(
                    ssid=ssid,
                    bssid=bssid,
                    capabilities=b.get('capabilities'),
                    timestamp=b.get('timestamp'),
                    beacon_interval=b.get('beacon_interval'),
                    signal_strength=b.get('signal_strength'),
                    channel=b.get('channel'),
                )
                session.add(bp)

                if ssid:
                    wifi = session.query(Wifi).filter(Wifi.ssid == ssid).first()
                    if wifi:
                        wifi.last_active_time = datetime.now()
                    else:
                        wifi = Wifi(ssid=ssid)
                        session.add(wifi)

                try:
                    redis_client.publish('beacons', json.dumps({
                        'ssid': ssid,
                        'bssid': bssid,
                        'signal_strength': b.get('signal_strength'),
                        'channel': b.get('channel'),
                    }))
                except Exception as e:
                    logger.warning(f"Redis publish failed: {e}")

                processed += 1

            session.commit()
            return jsonify({'processed': processed})
        except Exception as e:
            session.rollback()
            logger.error(f"Upload beacons failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/sensor/probes', methods=['POST'])
    def upload_probes():
        """批量上传 Probe Request 帧，upsert Device 和 DeviceWifi"""
        data = request.get_json()
        if not data or 'probes' not in data:
            return jsonify({'error': 'Missing probes field'}), 400

        session = next(get_session())
        try:
            processed = 0
            for p in data['probes']:
                mac_address = p.get('mac_address')
                if not mac_address:
                    continue

                device = session.query(Device).filter(
                    Device.mac_address == mac_address
                ).first()
                if device:
                    device.update_time = datetime.now()
                else:
                    device = Device(mac_address=mac_address)
                    session.add(device)
                    session.flush()

                ssid = p.get('ssid')
                if ssid:
                    wifi = session.query(Wifi).filter(Wifi.ssid == ssid).first()
                    if not wifi:
                        wifi = Wifi(ssid=ssid)
                        session.add(wifi)
                        session.flush()

                    existing = session.query(DeviceWifi).filter(
                        DeviceWifi.device_id == device.id,
                        DeviceWifi.wifi_id == wifi.id,
                    ).first()
                    if not existing:
                        assoc = DeviceWifi(device_id=device.id, wifi_id=wifi.id)
                        session.add(assoc)

                try:
                    redis_client.publish('devices', json.dumps({
                        'mac_address': mac_address,
                        'ssid': ssid,
                        'signal_strength': p.get('signal_strength'),
                        'channel': p.get('channel'),
                    }))
                except Exception as e:
                    logger.warning(f"Redis publish failed: {e}")

                processed += 1

            session.commit()
            return jsonify({'processed': processed})
        except Exception as e:
            session.rollback()
            logger.error(f"Upload probes failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
```

- [ ] **Step 2: 注册 sensor 路由到 Flask app — 挂载上传端点**
文件: `stranger-air-sensor-api/src/api/app.py:4-12`（替换整个文件）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from flask import Flask
from flask_cors import CORS
from flask_socketio import SocketIO

from src.api.routes import register_routes
from src.api.sensor_routes import register_sensor_routes
from src.api.ws import register_socketio

app = Flask(__name__)
CORS(app, resources={r"/api/*": {"origins": "*"}})
socketio = SocketIO(app, cors_allowed_origins="*", async_mode="threading")

register_routes(app)
register_sensor_routes(app)
register_socketio(socketio)

if __name__ == '__main__':
    socketio.run(app, debug=True, host='0.0.0.0', port=48297, allow_unsafe_werkzeug=True)
```

- [ ] **Step 3: 添加 requests 依赖到 requirements.txt — sensor 上传用**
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
```

- [ ] **Step 4: 安装依赖并验证导入**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && pip install -r requirements.txt 2>&1 | tail -5`
Expected:
  - Exit code: 0
  - Output does NOT contain: "ERR!" or "error"

- [ ] **Step 5: 验证 sensor_routes 可被正确导入**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python3 -c "from src.api.sensor_routes import register_sensor_routes; print('sensor_routes imported OK')"`
Expected:
  - Exit code: 0
  - Output contains: "sensor_routes imported OK"

- [ ] **Step 6: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/api/sensor_routes.py stranger-air-sensor-api/src/api/app.py stranger-air-sensor-api/requirements.txt && git commit -m "feat(api): add sensor data ingestion endpoints for beacons and probes"`

---

### Task 3: Build WiFi sensor script

**Depends on:** Task 2
**Files:**
- Create: `stranger-air-sensor-api/src/sensor/wifi_sensor.py`

- [ ] **Step 1: 创建 WiFi 传感器脚本 — 包含 monitor mode 管理、Scapy 抓包、批量上传**
文件: `stranger-air-sensor-api/src/sensor/wifi_sensor.py`（新建）

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
WiFi Sensor — Captures 802.11 frames from a monitor-mode adapter
and uploads parsed Beacon / Probe Request data to the stranger-air-sensor API.

Usage:
    sudo python3 src/sensor/wifi_sensor.py

Environment variables:
    SENSOR_API_URL       — API server base URL (default: http://localhost:48297)
    SENSOR_WIFI_PHY      — PHY to attach monitor interface (default: phy1)
    SENSOR_MONITOR_IFACE — monitor interface name (default: mon0)
    SENSOR_CHANNELS      — comma-separated channel list (default: 1,6,11)
    SENSOR_HOP_INTERVAL  — seconds per channel (default: 3)
    SENSOR_LOG_LEVEL     — logging level (default: INFO)
"""

import atexit
import json
import logging
import os
import subprocess
import sys
import threading
from typing import Dict, List, Optional

import requests
from scapy.all import sniff
from scapy.layers.dot11 import Dot11, Dot11Beacon, Dot11Elt, Dot11ProbeReq, RadioTap

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
API_BASE_URL = os.environ.get("SENSOR_API_URL", "http://localhost:48297")
WIFI_PHY = os.environ.get("SENSOR_WIFI_PHY", "phy1")
MONITOR_IFACE = os.environ.get("SENSOR_MONITOR_IFACE", "mon0")
CHANNELS = [int(c) for c in os.environ.get("SENSOR_CHANNELS", "1,6,11").split(",")]
HOP_INTERVAL = int(os.environ.get("SENSOR_HOP_INTERVAL", "3"))
LOG_LEVEL = os.environ.get("SENSOR_LOG_LEVEL", "INFO")

logging.basicConfig(
    level=getattr(logging, LOG_LEVEL, logging.INFO),
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Packet buffers (thread-safe)
# ---------------------------------------------------------------------------
_beacon_buffer: List[Dict] = []
_probe_buffer: List[Dict] = []
_buffer_lock = threading.Lock()


# ---------------------------------------------------------------------------
# Monitor mode management
# ---------------------------------------------------------------------------
def _run_cmd(cmd: List[str]) -> bool:
    """Run a subprocess command, return True on success."""
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        if result.returncode != 0:
            logger.warning(f"Command failed: {' '.join(cmd)} — {result.stderr.strip()}")
            return False
        return True
    except Exception as e:
        logger.error(f"Command error: {' '.join(cmd)} — {e}")
        return False


def setup_monitor_mode() -> bool:
    """Create a monitor-mode interface on the configured PHY."""
    logger.info(f"Setting up monitor mode: {MONITOR_IFACE} on {WIFI_PHY}")
    _run_cmd(["sudo", "ip", "link", "set", MONITOR_IFACE, "down"])
    _run_cmd(["sudo", "iw", "dev", MONITOR_IFACE, "del"])
    if not _run_cmd(["sudo", "iw", WIFI_PHY, "interface", "add", MONITOR_IFACE, "type", "monitor"]):
        logger.error("Failed to create monitor interface")
        return False
    if not _run_cmd(["sudo", "ip", "link", "set", MONITOR_IFACE, "up"]):
        logger.error("Failed to bring up monitor interface")
        return False
    logger.info(f"Monitor interface {MONITOR_IFACE} is up")
    return True


def cleanup_monitor_mode():
    """Remove the monitor-mode interface."""
    logger.info(f"Cleaning up monitor interface {MONITOR_IFACE}")
    _run_cmd(["sudo", "ip", "link", "set", MONITOR_IFACE, "down"])
    _run_cmd(["sudo", "iw", "dev", MONITOR_IFACE, "del"])


def set_channel(channel: int) -> bool:
    """Set the monitor interface to a specific channel."""
    return _run_cmd(["sudo", "iw", "dev", MONITOR_IFACE, "set", "channel", str(channel)])


# ---------------------------------------------------------------------------
# Packet parsing helpers
# ---------------------------------------------------------------------------
def freq_to_channel(freq) -> Optional[int]:
    """Convert frequency in MHz to WiFi channel number."""
    if freq is None:
        return None
    freq = int(freq)
    if 2412 <= freq <= 2472:
        return (freq - 2407) // 5
    if freq == 2484:
        return 14
    if 5170 <= freq <= 5885:
        return (freq - 5000) // 5
    return None


def get_ssid(packet) -> Optional[str]:
    """Extract SSID from a Dot11 management frame's tagged parameters."""
    try:
        elt = packet[Dot11Elt]
        while elt and isinstance(elt, Dot11Elt):
            if elt.ID == 0:
                if elt.info:
                    return elt.info.decode("utf-8", errors="replace")
                return None
            elt = elt.payload
    except (IndexError, AttributeError):
        pass
    return None


def extract_radiotap_info(packet) -> Dict:
    """Extract signal strength and channel from RadioTap header."""
    result = {"signal_strength": None, "channel": None}
    try:
        if packet.haslayer(RadioTap):
            rt = packet[RadioTap]
            sig = getattr(rt, "dBm_AntSignal", None)
            if sig is not None:
                result["signal_strength"] = int(sig)
            freq = getattr(rt, "ChannelFrequency", None)
            if freq:
                ch = freq_to_channel(freq)
                if ch:
                    result["channel"] = ch
    except (AttributeError, TypeError, ValueError):
        pass
    return result


def parse_beacon(packet) -> Optional[Dict]:
    """Parse a Beacon frame into a dict for upload."""
    try:
        bssid = packet[Dot11].addr3
        if not bssid:
            return None
        ssid = get_ssid(packet)
        meta = extract_radiotap_info(packet)
        capabilities = None
        timestamp_val = None
        beacon_interval = None
        if packet.haslayer(Dot11Beacon):
            beacon = packet[Dot11Beacon]
            capabilities = str(beacon.cap) if hasattr(beacon, "cap") else None
            timestamp_val = beacon.timestamp
            beacon_interval = beacon.beacon_interval
        return {
            "ssid": ssid,
            "bssid": bssid,
            "capabilities": capabilities,
            "timestamp": timestamp_val,
            "beacon_interval": beacon_interval,
            "signal_strength": meta["signal_strength"],
            "channel": meta["channel"],
        }
    except Exception as e:
        logger.debug(f"Failed to parse beacon: {e}")
        return None


def parse_probe(packet) -> Optional[Dict]:
    """Parse a Probe Request frame into a dict for upload."""
    try:
        mac_address = packet[Dot11].addr2
        if not mac_address:
            return None
        ssid = get_ssid(packet)
        meta = extract_radiotap_info(packet)
        return {
            "mac_address": mac_address,
            "ssid": ssid,
            "signal_strength": meta["signal_strength"],
            "channel": meta["channel"],
        }
    except Exception as e:
        logger.debug(f"Failed to parse probe: {e}")
        return None


# ---------------------------------------------------------------------------
# Packet callback
# ---------------------------------------------------------------------------
def packet_handler(packet):
    """Scapy sniff callback — parse and buffer captured frames."""
    if packet.haslayer(Dot11Beacon):
        beacon = parse_beacon(packet)
        if beacon:
            with _buffer_lock:
                _beacon_buffer.append(beacon)
    if packet.haslayer(Dot11ProbeReq):
        probe = parse_probe(packet)
        if probe:
            with _buffer_lock:
                _probe_buffer.append(probe)


# ---------------------------------------------------------------------------
# API upload
# ---------------------------------------------------------------------------
def _dedup_beacons(beacons: List[Dict]) -> List[Dict]:
    """Deduplicate beacons by (ssid, bssid), keeping the latest."""
    seen = {}
    for b in beacons:
        key = (b.get("ssid"), b.get("bssid"))
        seen[key] = b
    return list(seen.values())


def _dedup_probes(probes: List[Dict]) -> List[Dict]:
    """Deduplicate probes by mac_address, keeping the latest."""
    seen = {}
    for p in probes:
        seen[p.get("mac_address")] = p
    return list(seen.values())


def upload_data():
    """Upload buffered data to the API server."""
    global _beacon_buffer, _probe_buffer

    with _buffer_lock:
        beacons = _beacon_buffer[:]
        probes = _probe_buffer[:]
        _beacon_buffer = []
        _probe_buffer = []

    if not beacons and not probes:
        return

    beacons = _dedup_beacons(beacons)
    probes = _dedup_probes(probes)

    if beacons:
        try:
            resp = requests.post(
                f"{API_BASE_URL}/api/sensor/beacons",
                json={"beacons": beacons},
                timeout=10,
            )
            if resp.status_code == 200:
                logger.info(f"Uploaded {len(beacons)} beacons")
            else:
                logger.warning(f"Beacon upload failed: {resp.status_code}")
                with _buffer_lock:
                    _beacon_buffer.extend(beacons)
        except requests.RequestException as e:
            logger.warning(f"Beacon upload error: {e}")
            with _buffer_lock:
                _beacon_buffer.extend(beacons)

    if probes:
        try:
            resp = requests.post(
                f"{API_BASE_URL}/api/sensor/probes",
                json={"probes": probes},
                timeout=10,
            )
            if resp.status_code == 200:
                logger.info(f"Uploaded {len(probes)} probes")
            else:
                logger.warning(f"Probe upload failed: {resp.status_code}")
                with _buffer_lock:
                    _probe_buffer.extend(probes)
        except requests.RequestException as e:
            logger.warning(f"Probe upload error: {e}")
            with _buffer_lock:
                _probe_buffer.extend(probes)


# ---------------------------------------------------------------------------
# Main loop
# ---------------------------------------------------------------------------
def main():
    logger.info("=== WiFi Sensor Starting ===")
    logger.info(f"API: {API_BASE_URL}")
    logger.info(f"PHY: {WIFI_PHY}, Monitor: {MONITOR_IFACE}")
    logger.info(f"Channels: {CHANNELS}, Hop interval: {HOP_INTERVAL}s")

    if not setup_monitor_mode():
        logger.error("Failed to setup monitor mode, exiting")
        sys.exit(1)

    atexit.register(cleanup_monitor_mode)

    channel_idx = 0

    try:
        while True:
            ch = CHANNELS[channel_idx % len(CHANNELS)]
            if set_channel(ch):
                logger.debug(f"Channel → {ch}")
            channel_idx += 1

            sniff(
                iface=MONITOR_IFACE,
                prn=packet_handler,
                timeout=HOP_INTERVAL,
                store=0,
            )

            upload_data()

    except KeyboardInterrupt:
        logger.info("Interrupted, shutting down...")
    finally:
        upload_data()
        cleanup_monitor_mode()

    logger.info("=== WiFi Sensor Stopped ===")


if __name__ == "__main__":
    main()
```

- [ ] **Step 2: 验证 sensor 脚本可被 Python 解析**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python3 -c "import ast; ast.parse(open('src/sensor/wifi_sensor.py').read()); print('Syntax OK')"`
Expected:
  - Exit code: 0
  - Output contains: "Syntax OK"

- [ ] **Step 3: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/sensor/wifi_sensor.py && git commit -m "feat(sensor): add WiFi sensor script with monitor mode, Scapy capture, and batch upload"`

---

### Task 4: End-to-end integration verification

**Depends on:** Task 3
**Files:** None (verification only)

- [ ] **Step 1: 启动 API 服务器 — 在后台运行 Flask app**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python3 -m src.api.app &`
Expected:
  - API server starts on port 48297
  - Output contains: "Running on" or no error output

- [ ] **Step 2: 验证 API health 端点**
Run: `curl -s http://localhost:48297/api/health`
Expected:
  - Exit code: 0
  - Output contains: `"status": "ok"`

- [ ] **Step 3: 手动测试 Beacon 上传端点**
Run: `curl -s -X POST http://localhost:48297/api/sensor/beacons -H "Content-Type: application/json" -d '{"beacons":[{"ssid":"TestNet","bssid":"AA:BB:CC:DD:EE:FF","capabilities":"ESS","signal_strength":-55,"channel":6}]}'`
Expected:
  - Exit code: 0
  - Output contains: `"processed": 1`

- [ ] **Step 4: 手动测试 Probe 上传端点**
Run: `curl -s -X POST http://localhost:48297/api/sensor/probes -H "Content-Type: application/json" -d '{"probes":[{"mac_address":"11:22:33:44:55:66","ssid":"TestNet","signal_strength":-60,"channel":6}]}'`
Expected:
  - Exit code: 0
  - Output contains: `"processed": 1`

- [ ] **Step 5: 验证数据已写入数据库**
Run: `curl -s http://localhost:48297/api/beacons?limit=5 | python3 -m json.tool | head -20`
Expected:
  - Exit code: 0
  - Output contains: "TestNet" and "AA:BB:CC:DD:EE:FF"

Run: `curl -s http://localhost:48297/api/devices?limit=5 | python3 -m json.tool | head -20`
Expected:
  - Exit code: 0
  - Output contains: "11:22:33:44:55:66"

- [ ] **Step 6: 启动真实 WiFi 传感器 — 用 RT3070 抓包**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && sudo python3 src/sensor/wifi_sensor.py`
Expected:
  - Output contains: "Monitor interface mon0 is up"
  - Output contains: "Uploaded" and "beacons"
  - Captures real 802.11 frames from nearby APs

- [ ] **Step 7: 验证真实抓包数据出现在 API**
Run: `curl -s http://localhost:48297/api/beacons?limit=10 | python3 -m json.tool | grep -E "ssid|bssid|signal" | head -20`
Expected:
  - Exit code: 0
  - Output contains: real SSIDs from nearby access points
  - signal_strength values are present (e.g., -49, -69)
