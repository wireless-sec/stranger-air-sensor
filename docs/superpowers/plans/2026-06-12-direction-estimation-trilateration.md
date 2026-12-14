# 真实方向估算 — 多传感器三角定位 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 实现基于多传感器的三角定位，让雷达上的设备位置从"MAC哈希假角度"变为"基于信号强度的真实估算位置"。支持传感器注册、位置配置、三角定位算法、前端传感器管理。

**Architecture:** 部署3+传感器 → 每个传感器上传时携带 sensor_id → 后端记录每个传感器的 RSSI 读数 → 三角定位服务根据多个传感器的距离估算计算设备坐标(x,y) → /api/radar 返回真实坐标 → 前端用真实坐标替代 MAC hash 角度。单传感器时降级为仅距离（无方向），显示在随机角度上并标注"方向未知"。

**Tech Stack:** Python 3.12 / NumPy（三角定位）/ Flask / SQLAlchemy / PostgreSQL / React + TypeScript + Canvas API

**Risks:**
- 三角定位精度依赖传感器数量和布局，少于3个传感器时无法定位 → 缓解：降级为距离圈显示
- RSSI 波动大（±5dBm），导致定位跳变 → 缓解：使用最近N次读数的加权平均
- 现有 sensor_routes 不带 sensor_id → 缓解：sensor_id 为可选参数，默认 "default"

---

### Task 1: Backend — Sensor 模型 + 传感器管理路由

**Depends on:** None
**Files:**
- Create: `stranger-air-sensor-api/src/models/sensor.py`
- Create: `stranger-air-sensor-api/alembic/versions/008_add_sensor_model.py`
- Create: `stranger-air-sensor-api/src/api/sensor_mgmt_routes.py`
- Modify: `stranger-air-sensor-api/src/models/__init__.py:4-16`
- Modify: `stranger-air-sensor-api/src/api/app.py:10,17`

- [ ] **Step 1: 创建 Sensor 模型 — 注册传感器及其物理位置**

```python
# stranger-air-sensor-api/src/models/sensor.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from typing import Optional

from sqlalchemy import Integer, String, Float, Boolean
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class Sensor(Base, TimestampMixin):
    """已注册的传感器节点"""
    __tablename__ = "sensors"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sensor_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True, comment="Unique sensor identifier")
    name: Mapped[Optional[str]] = mapped_column(String(100), nullable=True, comment="Human-readable name")
    pos_x: Mapped[Optional[float]] = mapped_column(Float, nullable=True, comment="X position in meters (relative to origin)")
    pos_y: Mapped[Optional[float]] = mapped_column(Float, nullable=True, comment="Y position in meters (relative to origin)")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, comment="Whether this sensor is active")
```

- [ ] **Step 2: 注册 Sensor 到 models/__init__.py**
文件: `stranger-air-sensor-api/src/models/__init__.py:4-16`

```python
from src.models.base import Base, TimestampMixin
from src.models.beacon_package import BeaconPackage
from src.models.ble_device import BLEDevice
from src.models.cell_tower import CellTower
from src.models.device import Device
from src.models.device_cluster import DeviceCluster
from src.models.device_wifi import DeviceWifi
from src.models.sensor import Sensor
from src.models.wifi import Wifi

__all__ = [
    "Base", "TimestampMixin", "BeaconPackage", "BLEDevice",
    "CellTower", "Device", "DeviceCluster", "DeviceWifi",
    "Sensor", "Wifi",
]
```

- [ ] **Step 3: 创建 Alembic 迁移 008**

```python
# stranger-air-sensor-api/alembic/versions/008_add_sensor_model.py
"""add sensors table

Revision ID: 008
Revises: 007
Create Date: 2026-06-12
"""
from alembic import op
import sqlalchemy as sa

revision = '008'
down_revision = '007'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'sensors',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('sensor_id', sa.String(64), unique=True, nullable=False),
        sa.Column('name', sa.String(100), nullable=True),
        sa.Column('pos_x', sa.Float(), nullable=True),
        sa.Column('pos_y', sa.Float(), nullable=True),
        sa.Column('is_active', sa.Boolean(), default=True, nullable=False),
        sa.Column('create_time', sa.DateTime(), nullable=True),
        sa.Column('update_time', sa.DateTime(), nullable=True),
    )


def downgrade() -> None:
    op.drop_table('sensors')
```

- [ ] **Step 4: 创建传感器管理路由 — 注册、配置位置、列表、删除**

```python
# stranger-air-sensor-api/src/api/sensor_mgmt_routes.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Sensor management routes — register, configure positions, list, delete."""
import logging
from datetime import datetime

from flask import jsonify, request
from sqlalchemy import desc

from src.db.device_database import get_session
from src.models import Sensor

logger = logging.getLogger(__name__)


def register_sensor_mgmt_routes(app):
    @app.route('/api/sensors', methods=['GET'])
    def list_sensors():
        """List all registered sensors."""
        session = next(get_session())
        try:
            sensors = session.query(Sensor).order_by(desc(Sensor.update_time)).all()
            return jsonify([{
                'id': s.id,
                'sensor_id': s.sensor_id,
                'name': s.name,
                'pos_x': s.pos_x,
                'pos_y': s.pos_y,
                'is_active': s.is_active,
                'create_time': s.create_time.isoformat() if s.create_time else None,
                'update_time': s.update_time.isoformat() if s.update_time else None,
            } for s in sensors])
        finally:
            session.close()

    @app.route('/api/sensors', methods=['POST'])
    def register_sensor():
        """Register a new sensor or update existing one."""
        data = request.get_json()
        if not data or 'sensor_id' not in data:
            return jsonify({'error': 'Missing sensor_id'}), 400

        session = next(get_session())
        try:
            sensor = session.query(Sensor).filter(
                Sensor.sensor_id == data['sensor_id']
            ).first()

            if sensor:
                # Update existing
                if 'name' in data:
                    sensor.name = data['name']
                if 'pos_x' in data:
                    sensor.pos_x = data['pos_x']
                if 'pos_y' in data:
                    sensor.pos_y = data['pos_y']
                sensor.update_time = datetime.now()
            else:
                sensor = Sensor(
                    sensor_id=data['sensor_id'],
                    name=data.get('name'),
                    pos_x=data.get('pos_x'),
                    pos_y=data.get('pos_y'),
                    is_active=True,
                )
                session.add(sensor)

            session.commit()
            return jsonify({
                'id': sensor.id,
                'sensor_id': sensor.sensor_id,
                'name': sensor.name,
                'pos_x': sensor.pos_x,
                'pos_y': sensor.pos_y,
            })
        except Exception as e:
            session.rollback()
            logger.error(f"Register sensor failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/sensors/<int:sensor_db_id>', methods=['DELETE'])
    def delete_sensor(sensor_db_id):
        """Delete a sensor registration."""
        session = next(get_session())
        try:
            sensor = session.query(Sensor).get(sensor_db_id)
            if not sensor:
                return jsonify({'error': 'Sensor not found'}), 404
            session.delete(sensor)
            session.commit()
            return jsonify({'deleted': True})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
```

- [ ] **Step 5: 注册 sensor_mgmt_routes 到 app.py**
文件: `stranger-air-sensor-api/src/api/app.py:10,17`

在 import 区添加:
```python
from src.api.sensor_mgmt_routes import register_sensor_mgmt_routes
```

在路由注册区添加（在 register_ble_routes 之后）:
```python
register_sensor_mgmt_routes(app)
```

- [ ] **Step 6: 运行迁移并验证**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -m alembic upgrade head 2>&1`
Expected:
  - Exit code: 0
  - Output contains: "Running upgrade 007 -> 008"

- [ ] **Step 7: 验证 API 可导入**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "from src.api.app import app; print('OK')" 2>&1`
Expected:
  - Exit code: 0
  - Output contains: "OK"

- [ ] **Step 8: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/models/sensor.py stranger-air-sensor-api/src/models/__init__.py stranger-air-sensor-api/alembic/versions/008_add_sensor_model.py stranger-air-sensor-api/src/api/sensor_mgmt_routes.py stranger-air-sensor-api/src/api/app.py && git commit -m "feat(api): add Sensor model, migration, and sensor management routes"`

---

### Task 2: Backend — 信号读数记录 + 传感器上传支持 sensor_id

**Depends on:** Task 1
**Files:**
- Create: `stranger-air-sensor-api/src/models/signal_reading.py`
- Create: `stranger-air-sensor-api/alembic/versions/009_add_signal_readings.py`
- Modify: `stranger-air-sensor-api/src/models/__init__.py:4-17`
- Modify: `stranger-air-sensor-api/src/api/sensor_routes.py:90-130`

- [ ] **Step 1: 创建 SignalReading 模型 — 记录每个传感器对每个设备的 RSSI 读数**

```python
# stranger-air-sensor-api/src/models/signal_reading.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from typing import Optional

from sqlalchemy import Integer, String, Float, ForeignKey, Index
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class SignalReading(Base, TimestampMixin):
    """每个传感器对每个设备的信号强度读数"""
    __tablename__ = "signal_readings"
    __table_args__ = (
        Index('ix_signal_readings_sensor_device', 'sensor_id', 'device_mac'),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sensor_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True, comment="Which sensor detected this")
    device_mac: Mapped[str] = mapped_column(String(17), nullable=False, index=True, comment="Device MAC address")
    signal_strength: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="RSSI in dBm")
    distance: Mapped[Optional[float]] = mapped_column(Float, nullable=True, comment="Estimated distance in meters")
```

- [ ] **Step 2: 注册 SignalReading 到 models/__init__.py**
文件: `stranger-air-sensor-api/src/models/__init__.py:4-17`

在 import 区添加:
```python
from src.models.signal_reading import SignalReading
```

在 __all__ 列表中添加:
```python
"SignalReading",
```

- [ ] **Step 3: 创建 Alembic 迁移 009**

```python
# stranger-air-sensor-api/alembic/versions/009_add_signal_readings.py
"""add signal_readings table

Revision ID: 009
Revises: 008
Create Date: 2026-06-12
"""
from alembic import op
import sqlalchemy as sa

revision = '009'
down_revision = '008'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'signal_readings',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('sensor_id', sa.String(64), nullable=False),
        sa.Column('device_mac', sa.String(17), nullable=False),
        sa.Column('signal_strength', sa.Integer(), nullable=True),
        sa.Column('distance', sa.Float(), nullable=True),
        sa.Column('create_time', sa.DateTime(), nullable=True),
        sa.Column('update_time', sa.DateTime(), nullable=True),
    )
    op.create_index('ix_signal_readings_sensor_device', 'signal_readings', ['sensor_id', 'device_mac'])


def downgrade() -> None:
    op.drop_index('ix_signal_readings_sensor_device')
    op.drop_table('signal_readings')
```

- [ ] **Step 4: 修改 sensor_routes.py 的 upload_probes — 支持 sensor_id 参数，写入 SignalReading**

文件: `stranger-air-sensor-api/src/api/sensor_routes.py:90-130`

在 upload_probes 函数开头（`data = request.get_json()` 之后）添加 sensor_id 提取:
```python
        sensor_id = data.get('sensor_id', 'default')
```

在 sensor_routes.py 顶部 import 区添加:
```python
from src.models import Device, Wifi, BeaconPackage, DeviceWifi, DeviceCluster, SignalReading
from src.services.cluster_service import process_random_mac_device
```

在 probe 处理循环中（`signal = p.get('signal_strength')` 保存到 device 之后），添加 SignalReading 记录:
```python
                    # Record per-sensor signal reading
                    signal = p.get('signal_strength')
                    if signal is not None:
                        distance = round(10 ** ((abs(signal) - 30) / 20), 1) if signal else None
                        reading = session.query(SignalReading).filter(
                            SignalReading.sensor_id == sensor_id,
                            SignalReading.device_mac == mac_address,
                        ).first()
                        if reading:
                            reading.signal_strength = signal
                            reading.distance = distance
                            reading.update_time = datetime.now()
                        else:
                            session.add(SignalReading(
                                sensor_id=sensor_id,
                                device_mac=mac_address,
                                signal_strength=signal,
                                distance=distance,
                            ))
```

这段代码应该放在 `device.update_time = datetime.now()` 之后、`ssid = p.get('ssid')` 之前。

- [ ] **Step 5: 运行迁移并验证**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -m alembic upgrade head 2>&1`
Expected:
  - Exit code: 0
  - Output contains: "Running upgrade 008 -> 009"

- [ ] **Step 6: 验证 API 可导入**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "from src.api.app import app; print('OK')" 2>&1`
Expected:
  - Exit code: 0
  - Output contains: "OK"

- [ ] **Step 7: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/models/signal_reading.py stranger-air-sensor-api/src/models/__init__.py stranger-air-sensor-api/alembic/versions/009_add_signal_readings.py stranger-air-sensor-api/src/api/sensor_routes.py && git commit -m "feat(api): add SignalReading model and per-sensor RSSI recording in probe upload"`

---

### Task 3: Backend — 三角定位服务

**Depends on:** Task 1, Task 2
**Files:**
- Create: `stranger-air-sensor-api/src/services/triangulation.py`

- [ ] **Step 1: 创建三角定位服务 — 多传感器 RSSI 到 (x,y) 坐标**

```python
# stranger-air-sensor-api/src/services/triangulation.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Trilateration service — estimate device (x, y) from multiple sensor RSSI readings.

Algorithm: Weighted Nonlinear Least Squares trilateration.
Given N sensors at known positions with estimated distances,
find (x, y) that minimizes the sum of squared differences
between measured and predicted distances.

Falls back to single-sensor distance estimation when only 1 sensor is available.
"""
import math
import logging
from typing import Optional, Dict, List, Tuple

logger = logging.getLogger(__name__)


def rssi_to_distance(rssi: int) -> float:
    """Convert RSSI (dBm) to estimated distance (meters) using log-distance model.

    Model: distance = 10 ^ ((|RSSI| - RSSI_at_1m) / (10 * path_loss_exponent))
    Default: RSSI_at_1m = -30, path_loss_exponent = 2.0 (free space)
    """
    rssi_at_1m = -30
    path_loss = 2.0
    try:
        distance = 10 ** ((abs(rssi) - abs(rssi_at_1m)) / (10 * path_loss))
        return max(0.5, min(distance, 100))  # Clamp to [0.5, 100] meters
    except (ValueError, ZeroDivisionError):
        return 10.0  # Default 10m on error


def trilaterate(
    sensor_positions: List[Tuple[str, float, float]],
    distances: List[float],
) -> Optional[Tuple[float, float]]:
    """Estimate (x, y) position from multiple sensor distance measurements.

    Uses iterative linearized least squares (Gauss-Newton) approach.

    Args:
        sensor_positions: List of (sensor_id, x, y) for each sensor
        distances: List of estimated distances corresponding to each sensor

    Returns:
        (x, y) estimated position, or None if insufficient data
    """
    if len(sensor_positions) < 2:
        return None

    n = len(sensor_positions)

    # Initial guess: weighted centroid of sensors
    cx = sum(s[1] for s in sensor_positions) / n
    cy = sum(s[2] for s in sensor_positions) / n

    # Gauss-Newton iterations
    for iteration in range(20):
        # Build linear system: A * delta = b
        a_matrix = []
        b_vector = []

        for i in range(n):
            sx, sy = sensor_positions[i][1], sensor_positions[i][2]
            dx = cx - sx
            dy = cy - sy
            predicted_dist = math.sqrt(dx * dx + dy * dy)

            if predicted_dist < 0.01:
                predicted_dist = 0.01

            # Partial derivatives
            dr_dx = dx / predicted_dist
            dr_dy = dy / predicted_dist

            weight = 1.0 / max(distances[i], 0.5)  # Weight closer sensors more

            a_matrix.append([weight * dr_dx, weight * dr_dy])
            b_vector.append(weight * (distances[i] - predicted_dist))

        # Solve 2x2 system: A^T * A * delta = A^T * b
        # A^T * A
        ata_00 = sum(a[0] * a[0] for a in a_matrix)
        ata_01 = sum(a[0] * a[1] for a in a_matrix)
        ata_11 = sum(a[1] * a[1] for a in a_matrix)
        atb_0 = sum(a_matrix[i][0] * b_vector[i] for i in range(n))
        atb_1 = sum(a_matrix[i][1] * b_vector[i] for i in range(n))

        # Solve 2x2
        det = ata_00 * ata_11 - ata_01 * ata_01
        if abs(det) < 1e-10:
            break

        delta_x = (ata_11 * atb_0 - ata_01 * atb_1) / det
        delta_y = (-ata_01 * atb_0 + ata_00 * atb_1) / det

        cx += delta_x
        cy += delta_y

        # Check convergence
        if abs(delta_x) < 0.01 and abs(delta_y) < 0.01:
            break

    return (round(cx, 2), round(cy, 2))


def estimate_device_position(
    readings_by_sensor: Dict[str, int],
    sensor_positions: Dict[str, Tuple[float, float]],
) -> Optional[Tuple[float, float, str]]:
    """Estimate device position from multiple sensor RSSI readings.

    Args:
        readings_by_sensor: {sensor_id: rssi} for each sensor that detected the device
        sensor_positions: {sensor_id: (x, y)} for each registered sensor

    Returns:
        (x, y, quality) or None
        quality: 'triangulated' (3+ sensors), 'bilateral' (2 sensors), None (1 sensor)
    """
    # Filter to sensors with known positions
    valid_sensors = []
    valid_distances = []
    for sensor_id, rssi in readings_by_sensor.items():
        if sensor_id in sensor_positions and rssi is not None:
            pos = sensor_positions[sensor_id]
            valid_sensors.append((sensor_id, pos[0], pos[1]))
            valid_distances.append(rssi_to_distance(rssi))

    if len(valid_sensors) >= 3:
        result = trilaterate(valid_sensors, valid_distances)
        if result:
            return (result[0], result[1], 'triangulated')
    elif len(valid_sensors) == 2:
        result = trilaterate(valid_sensors, valid_distances)
        if result:
            return (result[0], result[1], 'bilateral')
    elif len(valid_sensors) == 1:
        # Single sensor: return sensor position direction as fallback
        return None  # No direction info with single sensor

    return None
```

- [ ] **Step 2: 验证三角定位算法**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "
from src.services.triangulation import trilaterate, rssi_to_distance
# Test: 3 sensors at (0,0), (10,0), (0,10), device at (3,4)
sensors = [('s1', 0, 0), ('s2', 10, 0), ('s3', 0, 10)]
# distances from (3,4): 5.0, 8.06, 6.32
result = trilaterate(sensors, [5.0, 8.06, 6.32])
print(f'Estimated: {result}, Expected: (3.0, 4.0)')
assert result is not None
print('OK')
" 2>&1`
Expected:
  - Exit code: 0
  - Output contains: "OK"
  - Estimated position is close to (3.0, 4.0)

- [ ] **Step 3: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/services/triangulation.py && git commit -m "feat(api): add trilateration service for multi-sensor device positioning"`

---

### Task 4: Backend — 更新 radar 端点返回真实坐标

**Depends on:** Task 2, Task 3
**Files:**
- Modify: `stranger-air-sensor-api/src/api/routes.py:328-400`（radar 函数）

- [ ] **Step 1: 修改 radar 端点 — 聚合 SignalReading 数据，调用三角定位，返回真实 x,y**

文件: `stranger-air-sensor-api/src/api/routes.py`（替换 radar 函数，约在 line 328-400）

在 routes.py 顶部 import 区添加:
```python
from src.models import Device, Wifi, BeaconPackage, DeviceWifi, BLEDevice, DeviceCluster, CellTower, Sensor, SignalReading
from src.services.triangulation import estimate_device_position
```

替换 radar 函数为:
```python
    @app.route('/api/radar', methods=['GET'])
    def radar():
        """Return all devices with signal strength and estimated positions for radar."""
        session = next(get_session())
        try:
            # Load sensor positions
            sensors = session.query(Sensor).filter(Sensor.is_active == True).all()
            sensor_positions = {s.sensor_id: (s.pos_x or 0, s.pos_y or 0) for s in sensors if s.pos_x is not None}

            devices = session.query(Device).order_by(desc(Device.update_time)).limit(100).all()
            ble_devices = session.query(BLEDevice).order_by(desc(BLEDevice.update_time)).limit(50).all()
            cell_towers = session.query(CellTower).order_by(desc(CellTower.update_time)).limit(30).all()
            result = []

            for d in devices:
                first_seen = d.create_time
                last_seen = d.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0

                # Get per-sensor readings for triangulation
                readings = session.query(SignalReading).filter(
                    SignalReading.device_mac == d.mac_address
                ).all()
                readings_by_sensor = {r.sensor_id: r.signal_strength for r in readings if r.signal_strength is not None}

                # Estimate position
                pos = None
                position_quality = None
                if len(sensor_positions) >= 2 and len(readings_by_sensor) >= 2:
                    pos_result = estimate_device_position(readings_by_sensor, sensor_positions)
                    if pos_result:
                        pos = (pos_result[0], pos_result[1])
                        position_quality = pos_result[2]

                result.append({
                    'id': d.id,
                    'mac_address': d.mac_address,
                    'type': 'wifi',
                    'is_known': d.is_known,
                    'is_random_mac': d.is_random_mac,
                    'cluster_id': d.cluster_id,
                    'signal_strength': d.last_signal_strength,
                    'is_online': (last_seen and duration < 3600),
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'pos_x': pos[0] if pos else None,
                    'pos_y': pos[1] if pos else None,
                    'position_quality': position_quality,
                    'sensor_count': len(readings_by_sensor),
                })

            for b in ble_devices:
                first_seen = b.create_time
                last_seen = b.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                result.append({
                    'id': b.id,
                    'mac_address': b.mac_address,
                    'type': 'ble',
                    'name': b.name,
                    'is_known': b.is_known,
                    'is_random_mac': b.is_random_mac,
                    'signal_strength': b.last_signal_strength,
                    'is_online': (last_seen and duration < 3600),
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'pos_x': None,
                    'pos_y': None,
                    'position_quality': None,
                    'sensor_count': 0,
                })

            for t in cell_towers:
                first_seen = t.create_time
                last_seen = t.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                result.append({
                    'id': t.id,
                    'mac_address': f"TOWER-{t.arfcn or t.id}-{t.pci or 0}",
                    'type': 'cellular',
                    'name': t.band or t.network_type or 'Cell Tower',
                    'is_known': t.is_known,
                    'is_random_mac': False,
                    'signal_strength': t.signal_strength,
                    'is_online': (last_seen and duration < 3600),
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'pos_x': None,
                    'pos_y': None,
                    'position_quality': None,
                    'sensor_count': 0,
                })
            return jsonify(result)
        finally:
            session.close()
```

- [ ] **Step 2: 验证 API 正常**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "from src.api.app import app; print('OK')" 2>&1`
Expected:
  - Exit code: 0
  - Output contains: "OK"

- [ ] **Step 3: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/api/routes.py && git commit -m "feat(api): radar endpoint returns triangulated device positions from multi-sensor readings"`

---

### Task 5: Sensor Script — 添加 sensor_id 配置

**Depends on:** Task 2
**Files:**
- Modify: `stranger-air-sensor-api/src/sensor/wifi_sensor.py:35-40,194,224`

- [ ] **Step 1: 修改 wifi_sensor.py — 添加 SENSOR_ID 环境变量，在上传时携带**

文件: `stranger-air-sensor-api/src/sensor/wifi_sensor.py:35`（在 SENSOR_LOG_LEVEL 之后添加）

```python
SENSOR_ID = os.environ.get("SENSOR_ID", "default")
```

修改 upload_data 函数中的 probes 上传（约在 line 304-310），在 json body 中添加 sensor_id:
```python
            resp = requests.post(
                f"{API_BASE_URL}/api/sensor/probes",
                json={"probes": probes, "sensor_id": SENSOR_ID},
                timeout=10,
            )
```

同样修改 beacons 上传（约在 line 287-293），添加 sensor_id:
```python
            resp = requests.post(
                f"{API_BASE_URL}/api/sensor/beacons",
                json={"beacons": beacons, "sensor_id": SENSOR_ID},
                timeout=10,
            )
```

修改 main 函数的启动日志（约在 line 327-330），显示 sensor_id:
```python
    logger.info(f"=== WiFi Sensor Starting (ID: {SENSOR_ID}) ===")
```

- [ ] **Step 2: 验证传感器脚本可导入**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "import src.sensor.wifi_sensor; print('OK')" 2>&1`
Expected:
  - Exit code: 0
  - Output contains: "OK"

- [ ] **Step 3: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/sensor/wifi_sensor.py && git commit -m "feat(sensor): add SENSOR_ID env var to wifi sensor for multi-sensor identification"`

---

### Task 6: Frontend — 真实位置雷达 + 传感器管理

**Depends on:** Task 4
**Files:**
- Modify: `stranger-air-sensor-web/src/types/index.ts`（RadarDevice 增加 pos_x/pos_y/position_quality/sensor_count + 添加 Sensor interface）
- Modify: `stranger-air-sensor-web/src/api/client.ts`（添加传感器 API）
- Modify: `stranger-air-sensor-web/src/components/RadarView.tsx:14-21,205`（用真实坐标替代 MAC hash）
- Modify: `stranger-air-sensor-web/src/pages/Radar.tsx`（传感器管理面板）

- [ ] **Step 1: 更新 types/index.ts — RadarDevice 增加位置字段，添加 Sensor 接口**

文件: `stranger-air-sensor-web/src/types/index.ts`（修改 RadarDevice 接口，在末尾添加 Sensor）

修改 RadarDevice:
```typescript
export interface RadarDevice {
  id: number;
  mac_address: string;
  type: 'wifi' | 'ble' | 'cellular';
  name?: string;
  is_known: boolean;
  is_random_mac: boolean;
  cluster_id?: number | null;
  signal_strength: number | null;
  is_online: boolean;
  last_seen: string | null;
  pos_x: number | null;
  pos_y: number | null;
  position_quality: 'triangulated' | 'bilateral' | null;
  sensor_count: number;
}
```

在文件末尾添加:
```typescript
export interface Sensor {
  id: number;
  sensor_id: string;
  name: string | null;
  pos_x: number | null;
  pos_y: number | null;
  is_active: boolean;
  create_time: string | null;
  update_time: string | null;
}
```

- [ ] **Step 2: 更新 api/client.ts — 添加传感器管理 API**

文件: `stranger-air-sensor-web/src/api/client.ts`

在 import 行添加 `Sensor`:
```typescript
import type { ..., RadarDevice, CellTower, Sensor } from '../types';
```

在 api 对象的 cellular 区块之后添加:
```typescript
  // Sensors
  sensors: () => fetchJSON<Sensor[]>('/api/sensors'),
  registerSensor: (data: { sensor_id: string; name?: string; pos_x?: number; pos_y?: number }) =>
    postJSON<Sensor>('/api/sensors', data),
  deleteSensor: (id: number) =>
    postJSON<{ deleted: boolean }>(`/api/sensors/${id}`),
```

- [ ] **Step 3: 重写 RadarView.tsx — 用真实坐标渲染设备位置，无坐标时降级显示**

文件: `stranger-air-sensor-web/src/components/RadarView.tsx`

替换 `macToAngle` 函数和 `rssiToDistance` 函数为新的定位逻辑:

```typescript
/** Convert meters to radar coordinate (0=center, 1=edge) */
const RADAR_SCALE = 25; // 25 meters = full radar radius

function metersToRadar(meters: number): number {
  return Math.min(1, Math.max(0.05, meters / RADAR_SCALE));
}

/** Convert RSSI to estimated distance in meters */
function rssiToMeters(rssi: number | null): number {
  if (rssi === null) return 15; // Default ~15m when no signal data
  const dist = Math.pow(10, (Math.abs(rssi) - 30) / 20);
  return Math.max(0.5, Math.min(dist, RADAR_SCALE));
}

/** Deterministic angle from MAC — ONLY used when no real position available */
function macToAngle(mac: string): number {
  let hash = 0;
  for (let i = 0; i < mac.length; i++) {
    hash = ((hash << 5) - hash) + mac.charCodeAt(i);
    hash |= 0;
  }
  return (Math.abs(hash) % 360) * (Math.PI / 180);
}
```

修改设备 blip 渲染部分（约在 `const dist = rssiToDistance(...)` 处），替换为:

```typescript
        // Determine blip position: real coordinates if available, else RSSI-based fallback
        let bx: number, by: number;
        let hasRealPosition = false;

        if (dev.pos_x !== null && dev.pos_y !== null) {
          // Real triangulated position — convert from meters to radar coordinates
          bx = x0 + (dev.pos_x / RADAR_SCALE) * r;
          by = y0 - (dev.pos_y / RADAR_SCALE) * r; // Y is inverted (up = positive)
          hasRealPosition = true;
        } else {
          // Fallback: RSSI distance + MAC hash angle
          const distMeters = rssiToMeters(dev.signal_strength);
          const distNorm = metersToRadar(distMeters);
          const angle = macToAngle(dev.mac_address);
          bx = x0 + Math.cos(angle) * distNorm * r;
          by = y0 + Math.sin(angle) * distNorm * r;
        }
```

在 blip 渲染中，为有真实位置的设备添加特殊标记（在 MAC label 旁添加定位质量标记）:
```typescript
        // Position quality indicator
        if (dev.position_quality === 'triangulated') {
          ctx.font = '8px sans-serif';
          ctx.fillStyle = '#52c41a';
          ctx.fillText('📍', bx + 8, by - blipSize - 3);
        } else if (dev.position_quality === 'bilateral') {
          ctx.font = '8px sans-serif';
          ctx.fillStyle = '#fa8c16';
          ctx.fillText('📍', bx + 8, by - blipSize - 3);
        }
```

- [ ] **Step 4: 更新 Radar.tsx — 添加传感器管理面板，更新帮助说明**

文件: `stranger-air-sensor-web/src/pages/Radar.tsx`

在 "How it works" 的帮助面板中更新方向说明:
- 将 "角度位置由 MAC 地址哈希决定（仅用于区分不同设备，不代表真实方位）" 替换为:
```
<div>5. <b>方向估算：</b>部署 3 个以上传感器时，通过三角定位确定真实位置</div>
<div>6. <b>单个传感器：</b>无法判断方向，设备显示在随机角度（标注"方向未知"）</div>
```

在 stats sidebar 中添加传感器数量:
```tsx
<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
  <span style={{ fontSize: 13 }}>
    <GlobalOutlined style={{ marginRight: 6, color: '#13c2c2' }} />
    活跃传感器
    <Tooltip title="已注册并在线的传感器节点。3个以上传感器可启用三角定位。">
      <InfoCircleOutlined style={{ marginLeft: 4, color: '#bbb', fontSize: 10 }} />
    </Tooltip>
  </span>
  <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#13c2c2' }}>{sensorCount}</Text>
</div>
```

添加 `sensorCount` 计算（从 radar API 返回的 sensor readings 推断，或添加独立的 sensors API 调用）。

- [ ] **Step 5: 验证前端编译**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx tsc --noEmit && npx vite build 2>&1 | tail -5`
Expected:
  - Exit code: 0
  - Output contains: "built in"

- [ ] **Step 6: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-web/src/types/index.ts stranger-air-sensor-web/src/api/client.ts stranger-air-sensor-web/src/components/RadarView.tsx stranger-air-sensor-web/src/pages/Radar.tsx && git commit -m "feat(web): radar uses real triangulated positions, sensor management, updated help text"`
