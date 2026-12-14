# Cellular Network Support Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 添加蜂窝网络基站监测功能，支持 RTL-SDR 被动扫描和 USB Modem 两种数据源，检测附近基站信号、记录基站信息、识别异常基站（潜在的 IMSI catcher），集成到雷达可视化和前端页面。

**Architecture:** Cellular 传感器脚本检测硬件 → RTL-SDR 扫描蜂窝频段 / ModemManager 读取 USB modem 信息 → HTTP POST `/api/sensor/cellular` → CellTower 模型存入 PostgreSQL → Redis 推送 → 前端基站列表页 + 雷达集成显示。无硬件时传感器脚本优雅跳过。

**Tech Stack:** Python 3.12 / pyrtlsdr + numpy (RTL-SDR) / subprocess mmcli (ModemManager) / Flask / SQLAlchemy / PostgreSQL / React + TypeScript

**Risks:**
- RTL-SDR 需要硬件和驱动 → 缓解：传感器脚本运行时检测硬件，无硬件跳过不报错
- 蜂窝频段因国家不同 → 缓解：配置常用频段列表，支持环境变量自定义
- 被动扫描无法获取完整基站 ID → 缓解：用频率+信号强度+PCI 组合作为指纹

---

### Task 1: Backend Data Layer — CellTower model + migration

**Depends on:** None
**Files:**
- Create: `stranger-air-sensor-api/src/models/cell_tower.py`
- Create: `stranger-air-sensor-api/alembic/versions/007_add_cell_tower.py`
- Modify: `stranger-air-sensor-api/src/models/__init__.py:3-14`

- [ ] **Step 1: 创建 CellTower 模型 — 存储检测到的蜂窝基站信息**

```python
# stranger-air-sensor-api/src/models/cell_tower.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from typing import Optional

from sqlalchemy import Integer, String, Boolean
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class CellTower(Base, TimestampMixin):
    """检测到的蜂窝基站"""
    __tablename__ = "cell_towers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    mcc: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Mobile Country Code")
    mnc: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Mobile Network Code")
    lac: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Location Area Code")
    cell_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Cell ID")
    arfcn: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Absolute RF Channel Number")
    pci: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Physical Cell ID (LTE)")
    band: Mapped[Optional[str]] = mapped_column(String(20), nullable=True, comment="Frequency band e.g. LTE-B1")
    frequency_hz: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Center frequency in Hz")
    signal_strength: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Signal strength in dBm")
    network_type: Mapped[Optional[str]] = mapped_column(String(10), nullable=True, comment="2G/3G/4G/5G")
    is_known: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, comment="Known legitimate tower")
    source: Mapped[Optional[str]] = mapped_column(String(20), nullable=True, comment="rtlsdr / modem / manual")
```

- [ ] **Step 2: 注册 CellTower 到 models/__init__.py**
文件: `stranger-air-sensor-api/src/models/__init__.py:3-14`

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from src.models.base import Base, TimestampMixin
from src.models.beacon_package import BeaconPackage
from src.models.ble_device import BLEDevice
from src.models.cell_tower import CellTower
from src.models.device import Device
from src.models.device_cluster import DeviceCluster
from src.models.device_wifi import DeviceWifi
from src.models.wifi import Wifi

__all__ = [
    "Base", "TimestampMixin", "BeaconPackage", "BLEDevice",
    "CellTower", "Device", "DeviceCluster", "DeviceWifi", "Wifi",
]
```

- [ ] **Step 3: 创建 Alembic 迁移 007**

```python
# stranger-air-sensor-api/alembic/versions/007_add_cell_tower.py
"""add cell_towers table

Revision ID: 007
Revises: 006
Create Date: 2026-06-11
"""
from alembic import op
import sqlalchemy as sa

revision = '007'
down_revision = '006'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'cell_towers',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('mcc', sa.Integer(), nullable=True),
        sa.Column('mnc', sa.Integer(), nullable=True),
        sa.Column('lac', sa.Integer(), nullable=True),
        sa.Column('cell_id', sa.Integer(), nullable=True),
        sa.Column('arfcn', sa.Integer(), nullable=True),
        sa.Column('pci', sa.Integer(), nullable=True),
        sa.Column('band', sa.String(20), nullable=True),
        sa.Column('frequency_hz', sa.Integer(), nullable=True),
        sa.Column('signal_strength', sa.Integer(), nullable=True),
        sa.Column('network_type', sa.String(10), nullable=True),
        sa.Column('is_known', sa.Boolean(), default=False, nullable=False),
        sa.Column('source', sa.String(20), nullable=True),
        sa.Column('create_time', sa.DateTime(), nullable=True),
        sa.Column('update_time', sa.DateTime(), nullable=True),
    )


def downgrade() -> None:
    op.drop_table('cell_towers')
```

- [ ] **Step 4: 验证迁移**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python -m alembic upgrade head 2>&1`
Expected:
  - Exit code: 0
  - Output contains: "Running upgrade 006 -> 007"

- [ ] **Step 5: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/models/cell_tower.py stranger-air-sensor-api/src/models/__init__.py stranger-air-sensor-api/alembic/versions/007_add_cell_tower.py && git commit -m "feat(api): add CellTower model and migration for cellular monitoring"`

---

### Task 2: Backend API Layer — Cellular routes + stats integration

**Depends on:** Task 1
**Files:**
- Create: `stranger-air-sensor-api/src/api/cellular_routes.py`
- Modify: `stranger-air-sensor-api/src/api/app.py:7-18` (register cellular routes)
- Modify: `stranger-air-sensor-api/src/api/routes.py` (add cell_tower_count to stats)

- [ ] **Step 1: 创建 cellular_routes.py — 传感器上传 + 查询 + 标记已知 + 基站统计**

```python
# stranger-air-sensor-api/src/api/cellular_routes.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Cellular tower detection routes — sensor upload, query, and management."""
import json
import logging
from datetime import datetime

import redis
from flask import jsonify, request
from sqlalchemy import desc, func

from src.config import REDIS_URL
from src.db.device_database import get_session
from src.models import CellTower

logger = logging.getLogger(__name__)
redis_client = redis.from_url(REDIS_URL)


def register_cellular_routes(app):
    # ------------------------------------------------------------------
    # Sensor Upload
    # ------------------------------------------------------------------
    @app.route('/api/sensor/cellular', methods=['POST'])
    def upload_cellular():
        """Upload detected cell towers from sensor."""
        data = request.get_json()
        if not data or 'towers' not in data:
            return jsonify({'error': 'Missing towers field'}), 400

        session = next(get_session())
        try:
            processed = 0
            for t in data['towers']:
                arfcn = t.get('arfcn')
                pci = t.get('pci')
                frequency_hz = t.get('frequency_hz')
                source = t.get('source', 'unknown')

                # Deduplicate: match by arfcn+pci or frequency+pci
                existing = None
                if arfcn and pci:
                    existing = session.query(CellTower).filter(
                        CellTower.arfcn == arfcn,
                        CellTower.pci == pci,
                    ).first()
                elif frequency_hz and pci:
                    existing = session.query(CellTower).filter(
                        CellTower.frequency_hz == frequency_hz,
                        CellTower.pci == pci,
                    ).first()

                if existing:
                    existing.update_time = datetime.now()
                    if t.get('signal_strength') is not None:
                        existing.signal_strength = t['signal_strength']
                    if t.get('lac'):
                        existing.lac = t['lac']
                    if t.get('cell_id'):
                        existing.cell_id = t['cell_id']
                    if t.get('mcc'):
                        existing.mcc = t['mcc']
                    if t.get('mnc'):
                        existing.mnc = t['mnc']
                    if t.get('network_type'):
                        existing.network_type = t['network_type']
                else:
                    tower = CellTower(
                        mcc=t.get('mcc'),
                        mnc=t.get('mnc'),
                        lac=t.get('lac'),
                        cell_id=t.get('cell_id'),
                        arfcn=arfcn,
                        pci=pci,
                        band=t.get('band'),
                        frequency_hz=frequency_hz,
                        signal_strength=t.get('signal_strength'),
                        network_type=t.get('network_type'),
                        is_known=False,
                        source=source,
                    )
                    session.add(tower)

                try:
                    redis_client.publish('cellular', json.dumps({
                        'arfcn': arfcn,
                        'pci': pci,
                        'band': t.get('band'),
                        'signal_strength': t.get('signal_strength'),
                        'network_type': t.get('network_type'),
                        'frequency_hz': frequency_hz,
                    }))
                except Exception as e:
                    logger.warning(f"Redis publish failed: {e}")

                processed += 1

            session.commit()
            return jsonify({'processed': processed})
        except Exception as e:
            session.rollback()
            logger.error(f"Upload cellular failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    # ------------------------------------------------------------------
    # Cell Tower Query
    # ------------------------------------------------------------------
    @app.route('/api/cellular/towers', methods=['GET'])
    def list_towers():
        """List all detected cell towers."""
        limit = request.args.get('limit', 50, type=int)
        session = next(get_session())
        try:
            towers = session.query(CellTower).order_by(
                desc(CellTower.update_time)
            ).limit(limit).all()
            return jsonify([{
                'id': t.id,
                'mcc': t.mcc,
                'mnc': t.mnc,
                'lac': t.lac,
                'cell_id': t.cell_id,
                'arfcn': t.arfcn,
                'pci': t.pci,
                'band': t.band,
                'frequency_hz': t.frequency_hz,
                'signal_strength': t.signal_strength,
                'network_type': t.network_type,
                'is_known': t.is_known,
                'source': t.source,
                'create_time': t.create_time.isoformat() if t.create_time else None,
                'update_time': t.update_time.isoformat() if t.update_time else None,
            } for t in towers])
        finally:
            session.close()

    @app.route('/api/cellular/towers/<int:tower_id>', methods=['GET'])
    def get_tower(tower_id):
        """Get cell tower details."""
        session = next(get_session())
        try:
            t = session.query(CellTower).get(tower_id)
            if not t:
                return jsonify({'error': 'Tower not found'}), 404
            return jsonify({
                'id': t.id,
                'mcc': t.mcc,
                'mnc': t.mnc,
                'lac': t.lac,
                'cell_id': t.cell_id,
                'arfcn': t.arfcn,
                'pci': t.pci,
                'band': t.band,
                'frequency_hz': t.frequency_hz,
                'signal_strength': t.signal_strength,
                'network_type': t.network_type,
                'is_known': t.is_known,
                'source': t.source,
                'create_time': t.create_time.isoformat() if t.create_time else None,
                'update_time': t.update_time.isoformat() if t.update_time else None,
            })
        finally:
            session.close()

    @app.route('/api/cellular/towers/<int:tower_id>/mark-known', methods=['POST'])
    def mark_tower_known(tower_id):
        """Mark a cell tower as known legitimate."""
        session = next(get_session())
        try:
            t = session.query(CellTower).get(tower_id)
            if not t:
                return jsonify({'error': 'Tower not found'}), 404
            t.is_known = True
            session.commit()
            return jsonify({'id': t.id, 'is_known': True})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/cellular/towers/mark-all-known', methods=['POST'])
    def mark_all_towers_known():
        """Mark all current cell towers as known (baseline)."""
        session = next(get_session())
        try:
            updated = session.query(CellTower).filter(
                CellTower.is_known == False
            ).update({CellTower.is_known: True}, synchronize_session='fetch')
            session.commit()
            return jsonify({'updated': updated})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/cellular/stats', methods=['GET'])
    def cellular_stats():
        """Cell tower statistics."""
        session = next(get_session())
        try:
            total = session.query(func.count(CellTower.id)).scalar()
            known = session.query(func.count(CellTower.id)).filter(
                CellTower.is_known == True
            ).scalar()
            unknown = total - known
            return jsonify({
                'tower_count': total,
                'known_tower_count': known,
                'unknown_tower_count': unknown,
            })
        finally:
            session.close()
```

- [ ] **Step 2: 注册 cellular routes 到 app.py**
文件: `stranger-air-sensor-api/src/api/app.py:1-22`

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from flask import Flask
from flask_cors import CORS
from flask_socketio import SocketIO

from src.api.ble_routes import register_ble_routes
from src.api.cellular_routes import register_cellular_routes
from src.api.routes import register_routes
from src.api.sensor_routes import register_sensor_routes
from src.api.ws import register_socketio

app = Flask(__name__)
CORS(app, resources={r"/api/*": {"origins": "*"}})
socketio = SocketIO(app, cors_allowed_origins="*", async_mode="threading")

register_routes(app)
register_sensor_routes(app)
register_ble_routes(app)
register_cellular_routes(app)
register_socketio(socketio)

if __name__ == '__main__':
    socketio.run(app, debug=True, host='0.0.0.0', port=48297, allow_unsafe_werkzeug=True)
```

- [ ] **Step 3: 在 stats 端点中添加 cell_tower_count**
文件: `stranger-air-sensor-api/src/api/routes.py`（在 stats endpoint 的 jsonify 中添加）

在 stats 函数的返回 dict 中（`'ble_stranger_count'` 行之后）添加:
```python
                'cell_tower_count': session.query(func.count(CellTower.id)).scalar(),
```

注意：需要在 routes.py 顶部的 import 行中添加 CellTower:
```python
from src.models import Device, Wifi, BeaconPackage, DeviceWifi, BLEDevice, DeviceCluster, CellTower
```

- [ ] **Step 4: 验证 API 启动**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python -c "from src.api.app import app; print('OK')" && curl -s http://localhost:48297/api/cellular/stats | python3 -m json.tool`
Expected:
  - Exit code: 0
  - Output contains "tower_count"

- [ ] **Step 5: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/api/cellular_routes.py stranger-air-sensor-api/src/api/app.py stranger-air-sensor-api/src/api/routes.py && git commit -m "feat(api): add cellular tower routes, sensor upload, and stats"`

---

### Task 3: Sensor Script — cellular_sensor.py

**Depends on:** Task 2
**Files:**
- Create: `stranger-air-sensor-api/src/sensor/cellular_sensor.py`

- [ ] **Step 1: 创建 cellular_sensor.py — 支持 RTL-SDR 和 ModemManager 后端**

```python
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Cellular tower detection sensor.

Supports two backends:
1. RTL-SDR: Passive scanning of cellular bands via SDR
2. ModemManager: Read cell info from USB LTE modem via mmcli

Usage:
  python cellular_sensor.py --api-url http://localhost:48297 --backend auto
"""
import argparse
import json
import logging
import subprocess
import sys
import time
from datetime import datetime

import requests

logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s')
logger = logging.getLogger(__name__)

# Common cellular frequency bands (Hz) - adjust for your region
DEFAULT_BANDS = {
    # GSM
    'GSM-900':  (925_000_000, 960_000_000),
    'GSM-1800': (1805_000_000, 1880_000_000),
    # LTE (common bands)
    'LTE-B1':   (2110_000_000, 2170_000_000),
    'LTE-B3':   (1805_000_000, 1880_000_000),
    'LTE-B7':   (2620_000_000, 2690_000_000),
    'LTE-B38':  (2570_000_000, 2620_000_000),
    'LTE-B40':  (2300_000_000, 2400_000_000),
    'LTE-B41':  (2496_000_000, 2690_000_000),
    # 5G NR (common bands)
    'NR-n78':   (3300_000_000, 3800_000_000),
}


def scan_rtlsdr(bands=None, sample_rate=2_000_000, duration_sec=5):
    """Scan cellular bands using RTL-SDR. Returns list of detected signals."""
    try:
        from rtlsdr import RtlSdr
        import numpy as np
    except ImportError:
        logger.warning("pyrtlsdr or numpy not installed. RTL-SDR backend unavailable.")
        return []

    bands = bands or DEFAULT_BANDS
    detections = []

    try:
        sdr = RtlSdr()
    except Exception as e:
        logger.warning(f"RTL-SDR not found: {e}")
        return []

    try:
        for band_name, (freq_low, freq_high) in bands.items():
            center_freq = (freq_low + freq_high) // 2
            bandwidth = freq_high - freq_low

            # Skip if bandwidth exceeds SDR capability (use center scan)
            if bandwidth > sample_rate:
                logger.info(f"Scanning {band_name} at {center_freq/1e6:.1f} MHz...")
                sdr.sample_rate = sample_rate
                sdr.center_freq = center_freq
                sdr.gain = 30

                try:
                    samples = sdr.read_samples(256 * 1024)
                    # Compute FFT
                    fft = np.fft.fft(samples)
                    power = np.abs(fft) ** 2
                    avg_power = np.mean(power)

                    # Detect peaks above threshold (3x average)
                    threshold = avg_power * 3
                    peak_indices = np.where(power > threshold)[0]

                    if len(peak_indices) > 0:
                        # Find strongest peak
                        strongest = peak_indices[np.argmax(power[peak_indices])]
                        freq_offset = (strongest - len(samples) / 2) * (sample_rate / len(samples))
                        detected_freq = center_freq + freq_offset
                        signal_dbm = int(10 * np.log10(power[strongest] + 1e-10)) - 60

                        logger.info(
                            f"  {band_name}: signal at {detected_freq/1e6:.1f} MHz, "
                            f"{signal_dbm} dBm, {len(peak_indices)} peaks"
                        )
                        detections.append({
                            'band': band_name,
                            'frequency_hz': int(detected_freq),
                            'signal_strength': signal_dbm,
                            'network_type': band_name.split('-')[0],
                            'source': 'rtlsdr',
                        })
                except Exception as e:
                    logger.warning(f"Error scanning {band_name}: {e}")
    finally:
        try:
            sdr.close()
        except Exception:
            pass

    return detections


def scan_modem():
    """Scan cell info from USB modem via ModemManager/mmcli."""
    detections = []
    try:
        result = subprocess.run(
            ['mmcli', '-m', '0', '--output-json'],
            capture_output=True, text=True, timeout=10
        )
        if result.returncode != 0:
            logger.info("No ModemManager modem found")
            return []

        modem_info = json.loads(result.stdout)
        modem = modem_info.get('modem', {})

        # Check for 4G/LTE signal info
        access_tech = modem.get('generic', {}).get('access-technologies', {}).get('current', '')
        signal = modem.get('generic', {}).get('signal-quality', {})

        if signal:
            strength_pct = signal.get('value', 0)
            # Convert percentage to approximate dBm (-51 to -113 dBm)
            signal_dbm = int(-113 + (strength_pct * 62 / 100))

            # Get specific LTE/5G cell info
            cells = []
            for tech in ['lte', 'nr5g', 'umts', 'gsm']:
                tech_info = modem.get(tech, {})
                if tech_info:
                    cell = {
                        'signal_strength': signal_dbm,
                        'network_type': tech.upper(),
                        'source': 'modem',
                    }
                    if tech == 'lte':
                        cell['mcc'] = tech_info.get('mcc')
                        cell['mnc'] = tech_info.get('mnc')
                        cell['pci'] = tech_info.get('pci')
                        cell['arfcn'] = tech_info.get('earfcn')
                        cell['band'] = f"LTE-B{tech_info.get('band', 'unknown')}"
                        cell['frequency_hz'] = tech_info.get('frequency')
                    elif tech == 'gsm':
                        cell['mcc'] = tech_info.get('mcc')
                        cell['mnc'] = tech_info.get('mnc')
                        cell['lac'] = tech_info.get('lac')
                        cell['cell_id'] = tech_info.get('cid')
                        cell['arfcn'] = tech_info.get('arfcn')
                        cell['network_type'] = '2G'
                        cell['band'] = 'GSM'
                    elif tech == 'umts':
                        cell['mcc'] = tech_info.get('mcc')
                        cell['mnc'] = tech_info.get('mnc')
                        cell['lac'] = tech_info.get('lac')
                        cell['cell_id'] = tech_info.get('cid')
                        cell['arfcn'] = tech_info.get('uarfcn')
                        cell['network_type'] = '3G'
                        cell['band'] = 'UMTS'
                    elif tech == 'nr5g':
                        cell['mcc'] = tech_info.get('mcc')
                        cell['mnc'] = tech_info.get('mnc')
                        cell['pci'] = tech_info.get('pci')
                        cell['arfcn'] = tech_info.get('nrarfcn')
                        cell['network_type'] = '5G'
                        cell['band'] = f"NR-n{tech_info.get('band', 'unknown')}"

                    if cell.get('arfcn') or cell.get('frequency_hz'):
                        cells.append(cell)

            detections.extend(cells)

            if not cells and strength_pct > 0:
                # Modem connected but no detailed cell info
                detections.append({
                    'signal_strength': signal_dbm,
                    'network_type': access_tech.split('-')[-1].upper() if '-' in access_tech else '4G',
                    'source': 'modem',
                })

    except FileNotFoundError:
        logger.info("mmcli not found - ModemManager backend unavailable")
    except subprocess.TimeoutExpired:
        logger.warning("mmcli timed out")
    except json.JSONDecodeError:
        logger.warning("mmcli output parse error")

    return detections


def upload_towers(api_url, towers):
    """Upload detected cell towers to API."""
    if not towers:
        return
    try:
        resp = requests.post(
            f"{api_url}/api/sensor/cellular",
            json={'towers': towers},
            timeout=10,
        )
        if resp.ok:
            data = resp.json()
            logger.info(f"Uploaded {data.get('processed', 0)} cell towers")
        else:
            logger.warning(f"Upload failed: {resp.status_code}")
    except Exception as e:
        logger.warning(f"Upload error: {e}")


def main():
    parser = argparse.ArgumentParser(description='Cellular tower detection sensor')
    parser.add_argument('--api-url', default='http://localhost:48297', help='API server URL')
    parser.add_argument('--backend', choices=['rtlsdr', 'modem', 'auto'], default='auto',
                        help='Detection backend')
    parser.add_argument('--interval', type=int, default=30, help='Scan interval in seconds')
    args = parser.parse_args()

    logger.info(f"Cellular sensor starting (backend={args.backend}, interval={args.interval}s)")

    while True:
        towers = []

        if args.backend in ('auto', 'rtlsdr'):
            rtlsdr_towers = scan_rtlsdr()
            towers.extend(rtlsdr_towers)
            if rtlsdr_towers:
                logger.info(f"RTL-SDR: detected {len(rtlsdr_towers)} signals")

        if args.backend in ('auto', 'modem') and not towers:
            modem_towers = scan_modem()
            towers.extend(modem_towers)
            if modem_towers:
                logger.info(f"Modem: detected {len(modem_towers)} cells")

        if towers:
            upload_towers(args.api_url, towers)
        else:
            logger.info("No cellular signals detected")

        logger.info(f"Sleeping {args.interval}s...")
        time.sleep(args.interval)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        logger.info("Sensor stopped by user")
        sys.exit(0)
```

- [ ] **Step 2: 验证传感器脚本可导入**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python -c "import src.sensor.cellular_sensor; print('OK')" 2>&1`
Expected:
  - Exit code: 0
  - Output contains "OK"

- [ ] **Step 3: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/sensor/cellular_sensor.py && git commit -m "feat(sensor): add cellular sensor with RTL-SDR and ModemManager backends"`

---

### Task 4: Frontend — Cell tower page + types + navigation

**Depends on:** Task 2
**Files:**
- Modify: `stranger-air-sensor-web/src/types/index.ts` (add CellTower interface)
- Modify: `stranger-air-sensor-web/src/api/client.ts` (add cellular API methods)
- Create: `stranger-air-sensor-web/src/pages/CellTowers.tsx`
- Modify: `stranger-air-sensor-web/src/App.tsx` (add route + menu)

- [ ] **Step 1: 添加 CellTower 类型到 types/index.ts**
文件: `stranger-air-sensor-web/src/types/index.ts`（在文件末尾 RadarDevice 之后添加）

```typescript
export interface CellTower {
  id: number;
  mcc: number | null;
  mnc: number | null;
  lac: number | null;
  cell_id: number | null;
  arfcn: number | null;
  pci: number | null;
  band: string | null;
  frequency_hz: number | null;
  signal_strength: number | null;
  network_type: string | null;
  is_known: boolean;
  source: string | null;
  create_time: string | null;
  update_time: string | null;
}
```

- [ ] **Step 2: 添加 cellular API 方法到 client.ts**
文件: `stranger-air-sensor-web/src/api/client.ts`

在 import 行添加 `CellTower`:
```typescript
import type { Device, Wifi, BeaconPackage, Association, Stats, TimelineEvent, DeviceDetail, BLEDevice, DeviceCluster, DeviceClusterDetail, RadarDevice, CellTower } from '../types';
```

在 api 对象的 radar 方法之后添加:
```typescript
  // Cellular
  cellTowers: (limit = 50) => fetchJSON<CellTower[]>(`/api/cellular/towers?limit=${limit}`),
  cellTower: (id: number) => fetchJSON<CellTower>(`/api/cellular/towers/${id}`),
  markTowerKnown: (id: number) =>
    postJSON<{ id: number; is_known: boolean }>(`/api/cellular/towers/${id}/mark-known`),
  markAllTowersKnown: () =>
    postJSON<{ updated: number }>('/api/cellular/towers/mark-all-known'),
```

- [ ] **Step 3: 创建 CellTowers 页面**

```typescript
// stranger-air-sensor-web/src/pages/CellTowers.tsx
import { Table, Tag, Card, Row, Col, Statistic, Button, Tooltip, message, Space } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState, useCallback } from 'react';
import {
  SignalOutlined, SafetyCertificateOutlined, CheckCircleOutlined,
} from '@ant-design/icons';
import { api } from '../api/client';
import type { CellTower } from '../types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

export default function CellTowersPage() {
  const [towers, setTowers] = useState<CellTower[]>([]);
  const [loading, setLoading] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);

  const fetchTowers = useCallback(() => {
    api.cellTowers(200).then(setTowers).catch(() => {}).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchTowers();
    const timer = setInterval(fetchTowers, 15000);
    return () => clearInterval(timer);
  }, [fetchTowers]);

  const knownTowers = towers.filter(t => t.is_known);
  const unknownTowers = towers.filter(t => !t.is_known);

  const handleMarkKnown = useCallback(async (id: number) => {
    try {
      await api.markTowerKnown(id);
      message.success('已标记为已知基站');
      fetchTowers();
    } catch {
      message.error('标记失败');
    }
  }, [fetchTowers]);

  const handleMarkAllKnown = useCallback(async () => {
    setMarkingAll(true);
    try {
      const result = await api.markAllTowersKnown();
      message.success(`已将 ${result.updated} 个基站标记为已知`);
      fetchTowers();
    } catch {
      message.error('标记失败');
    } finally {
      setMarkingAll(false);
    }
  }, [fetchTowers]);

  const columns: ColumnsType<CellTower> = [
    {
      title: '频段',
      dataIndex: 'band',
      key: 'band',
      width: 100,
      render: (band: string | null) => (
        <Tag color="geekblue" style={{ fontSize: 11, fontFamily: 'var(--cyber-mono)' }}>
          {band || '—'}
        </Tag>
      ),
    },
    {
      title: '网络类型',
      dataIndex: 'network_type',
      key: 'network_type',
      width: 90,
      render: (type: string | null) => {
        const color = type === '5G' ? '#722ed1' : type === '4G' ? '#1677ff' : type === '3G' ? '#fa8c16' : '#52c41a';
        return <Tag color={color} style={{ fontSize: 11 }}>{type || '—'}</Tag>;
      },
    },
    {
      title: 'MCC/MNC',
      key: 'mcc_mnc',
      width: 100,
      render: (_, r) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>
          {r.mcc ?? '—'}/{r.mnc ?? '—'}
        </span>
      ),
    },
    {
      title: 'PCI',
      dataIndex: 'pci',
      key: 'pci',
      width: 60,
      render: (pci: number | null) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>{pci ?? '—'}</span>
      ),
    },
    {
      title: 'ARFCN',
      dataIndex: 'arfcn',
      key: 'arfcn',
      width: 80,
      render: (arfcn: number | null) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>{arfcn ?? '—'}</span>
      ),
    },
    {
      title: '信号强度',
      dataIndex: 'signal_strength',
      key: 'signal_strength',
      width: 90,
      sorter: (a, b) => (a.signal_strength ?? -200) - (b.signal_strength ?? -200),
      render: (s: number | null) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)', color: s && s > -60 ? '#52c41a' : s && s > -80 ? '#fa8c16' : '#ff4d4f' }}>
          {s ?? '—'} dBm
        </span>
      ),
    },
    {
      title: '频率',
      dataIndex: 'frequency_hz',
      key: 'frequency_hz',
      width: 110,
      render: (hz: number | null) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>
          {hz ? `${(hz / 1e6).toFixed(1)} MHz` : '—'}
        </span>
      ),
    },
    {
      title: '来源',
      dataIndex: 'source',
      key: 'source',
      width: 70,
      render: (s: string | null) => (
        <Tag style={{ fontSize: 10 }}>{s || '—'}</Tag>
      ),
    },
    {
      title: '身份',
      dataIndex: 'is_known',
      key: 'is_known',
      width: 80,
      render: (known: boolean) => known ? (
        <Tag color="green" style={{ fontSize: 11 }}>已知</Tag>
      ) : (
        <Tag color="red" style={{ fontSize: 11 }}>未知</Tag>
      ),
    },
    {
      title: '最近检测',
      dataIndex: 'update_time',
      key: 'update_time',
      width: 110,
      defaultSortOrder: 'descend',
      sorter: (a, b) => (a.update_time || '').localeCompare(b.update_time || ''),
      render: (t: string | null) => (
        <span style={{ fontSize: 12, color: 'var(--cyber-text-dim)' }}>
          {t ? dayjs(t).fromNow() : '—'}
        </span>
      ),
    },
    {
      title: '',
      key: 'action',
      width: 60,
      render: (_, record) => (
        !record.is_known ? (
          <Tooltip title="标记为已知">
            <Button
              type="link"
              size="small"
              icon={<SafetyCertificateOutlined />}
              onClick={() => handleMarkKnown(record.id)}
              style={{ fontSize: 12, color: '#52c41a' }}
            />
          </Tooltip>
        ) : null
      ),
    },
  ];

  return (
    <div style={{ padding: '24px 28px' }}>
      <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
        <SignalOutlined style={{ color: 'var(--cyber-primary)', fontSize: 22 }} />
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--cyber-text)' }}>
            蜂窝基站监测
          </h2>
          <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            检测到的周围蜂窝基站 · 支持RTL-SDR和USB Modem
          </span>
        </div>
        <Button
          icon={<SafetyCertificateOutlined />}
          onClick={handleMarkAllKnown}
          loading={markingAll}
          style={{ borderColor: '#52c41a', color: '#52c41a' }}
        >
          全部标记为已知
        </Button>
      </div>

      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="检测基站"
              value={towers.length}
              prefix={<SignalOutlined />}
              valueStyle={{ color: 'var(--cyber-primary)', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="已知基站"
              value={knownTowers.length}
              prefix={<CheckCircleOutlined />}
              valueStyle={{ color: '#52c41a', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="未知基站"
              value={unknownTowers.length}
              prefix={<SafetyCertificateOutlined />}
              valueStyle={{ color: unknownTowers.length > 0 ? '#ff4d4f' : '#52c41a', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
      </Row>

      <Table
        dataSource={towers}
        columns={columns}
        rowKey="id"
        loading={loading}
        pagination={{ pageSize: 15, size: 'small', showTotal: (total) => `共 ${total} 个基站` }}
        size="small"
      />
    </div>
  );
}
```

- [ ] **Step 4: 修改 App.tsx — 添加路由和导航**
文件: `stranger-air-sensor-web/src/App.tsx`

在 import 中添加:
```typescript
import CellTowers from './pages/CellTowers';
```

在 Menu items 中（雷达之后）添加:
```typescript
            { key: '/cellular', icon: <SignalOutlined />, label: '蜂窝基站' },
```

注意：需要在 import 的 icons 中添加 `SignalOutlined`。

在 Routes 中（radar 路由之后）添加:
```typescript
            <Route path="/cellular" element={<CellTowers />} />
```

- [ ] **Step 5: 验证前端编译**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx tsc --noEmit && npx vite build 2>&1 | tail -5`
Expected:
  - Exit code: 0
  - Output contains "built in"

- [ ] **Step 6: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-web/src/types/index.ts stranger-air-sensor-web/src/api/client.ts stranger-air-sensor-web/src/pages/CellTowers.tsx stranger-air-sensor-web/src/App.tsx && git commit -m "feat(web): add cellular tower page, types, API, and navigation"`
