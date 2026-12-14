# MAC 随机化对抗 — 虚拟设备聚类与智能告警 (v2)

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 解决 MAC 地址随机化导致的陌生人误报问题。将同一手机产生的多个随机 MAC 聚类为一个"虚拟设备"，并降低随机 MAC 设备的告警优先级，实现更精准的陌生人检测。

**Architecture:** Probe 上传 → 检测 is_random_mac → 随机 MAC 进入 Redis 时间窗口缓存 → 基于 SSID 集合 + 信号强度 + 时间窗口聚类 → 聚类结果写入 DeviceCluster 表 → 关联的 Device 记录 cluster_id → 陌生人告警附带聚类信息（"这可能是已见过的随机设备"）→ 前端展示聚类视图，用户可合并/拆分

**Tech Stack:** Python 3.12, Flask 3.0, SQLAlchemy 2.0, PostgreSQL, Redis 7, React 19, Ant Design 5, TypeScript 5

**Risks:**
- Migration 004 已被 BLE 占用，本 plan 使用 005 → 缓解：已确认现有 migration 文件
- 现有 models/__init__.py 含 BLEDevice，修改时必须保留 → 缓解：在代码中明确保留所有现有导出
- 现有 routes.py Stats 端点含 BLE 计数，修改时必须保留 → 缓解：在 stats 中追加聚类计数，不删除已有字段
- 聚类算法可能误合并不同设备 → 缓解：设置严格阈值（SSID 交集 ≥ 2，信号差 < 10dBm）
- Task 3 修改 sensor_routes.py 核心函数 → 缓解：聚类逻辑封装为独立函数调用

---

### Task 1: 新增 DeviceCluster 模型 + Migration

**Depends on:** None
**Files:**
- Create: `stranger-air-sensor-api/src/models/device_cluster.py`
- Modify: `stranger-air-sensor-api/src/models/device.py:1-17`
- Modify: `stranger-air-sensor-api/src/models/__init__.py:1-11`
- Create: `stranger-air-sensor-api/alembic/versions/005_add_device_cluster.py`

- [ ] **Step 1: 创建 DeviceCluster 模型 — 存储随机 MAC 聚类信息**

```python
# stranger-air-sensor-api/src/models/device_cluster.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""DeviceCluster — 将多个随机 MAC 设备聚类为一个虚拟设备。"""
from typing import Optional

from sqlalchemy import Integer, String, Text, Boolean
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class DeviceCluster(Base, TimestampMixin):
    """一组被认为来自同一物理设备的随机 MAC 设备。"""
    __tablename__ = "device_clusters"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    label: Mapped[str] = mapped_column(String(100), nullable=False, default="未命名聚类")
    # 聚类的指纹：该聚类中所有设备探测过的 SSID 集合（逗号分隔）
    ssid_fingerprint: Mapped[str] = mapped_column(Text, nullable=False, default="")
    # 最后一次聚类的信号强度范围
    signal_min: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    signal_max: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # 是否已由用户确认
    is_confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
```

- [ ] **Step 2: 修改 Device 模型 — 添加 cluster_id 外键字段**
文件: `stranger-air-sensor-api/src/models/device.py`（替换整个文件）

```python
# stranger-air-sensor-api/src/models/device.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from typing import Optional

from sqlalchemy import Integer, String, Boolean, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class Device(Base, TimestampMixin):
    """识别出的一个设备"""
    __tablename__ = "devices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    mac_address: Mapped[str] = mapped_column(String(17), unique=True, nullable=False, index=True)
    is_known: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_random_mac: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    cluster_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("device_clusters.id"), nullable=True, index=True
    )
```

- [ ] **Step 3: 更新 models/__init__.py — 添加 DeviceCluster 导出，保留所有现有导出**
文件: `stranger-air-sensor-api/src/models/__init__.py`（替换整个文件）

```python
# stranger-air-sensor-api/src/models/__init__.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from src.models.base import Base, TimestampMixin
from src.models.beacon_package import BeaconPackage
from src.models.ble_device import BLEDevice
from src.models.device import Device
from src.models.device_cluster import DeviceCluster
from src.models.device_wifi import DeviceWifi
from src.models.wifi import Wifi

__all__ = [
    "Base", "TimestampMixin", "BeaconPackage", "BLEDevice",
    "Device", "DeviceCluster", "DeviceWifi", "Wifi",
]
```

- [ ] **Step 4: 创建 Alembic Migration 005 — device_clusters 表 + devices.cluster_id**

```python
# stranger-air-sensor-api/alembic/versions/005_add_device_cluster.py
"""add device_clusters table and cluster_id to devices

Revision ID: 005
Revises: 004
Create Date: 2026-06-11
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '005'
down_revision: Union[str, None] = '004'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'device_clusters',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('label', sa.String(100), nullable=False, server_default='未命名聚类'),
        sa.Column('ssid_fingerprint', sa.Text(), nullable=False, server_default=''),
        sa.Column('signal_min', sa.Integer(), nullable=True),
        sa.Column('signal_max', sa.Integer(), nullable=True),
        sa.Column('is_confirmed', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('create_time', sa.DateTime(), server_default=sa.func.now()),
        sa.Column('update_time', sa.DateTime(), server_default=sa.func.now()),
    )
    op.add_column('devices', sa.Column(
        'cluster_id', sa.Integer(),
        sa.ForeignKey('device_clusters.id'),
        nullable=True,
    ))
    op.create_index('ix_devices_cluster_id', 'devices', ['cluster_id'])


def downgrade() -> None:
    op.drop_index('ix_devices_cluster_id', table_name='devices')
    op.drop_column('devices', 'cluster_id')
    op.drop_table('device_clusters')
```

- [ ] **Step 5: 运行 Migration**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. alembic upgrade head`
Expected:
  - Exit code: 0
  - Output contains: "Running upgrade" and "005"

- [ ] **Step 6: 验证模型可导入**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "from src.models import DeviceCluster, Device; print('DeviceCluster OK, table:', DeviceCluster.__tablename__); print('Device has cluster_id:', hasattr(Device, 'cluster_id'))"`
Expected:
  - Exit code: 0
  - Output contains: "DeviceCluster OK" and "True"

- [ ] **Step 7: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/models/device_cluster.py stranger-air-sensor-api/src/models/device.py stranger-air-sensor-api/src/models/__init__.py stranger-air-sensor-api/alembic/versions/005_add_device_cluster.py && git commit -m "feat(api): add DeviceCluster model and migration for MAC randomization clustering"`

---

### Task 2: 创建聚类服务 — 基于 Redis 时间窗口的 SSID 指纹聚类

**Depends on:** Task 1
**Files:**
- Create: `stranger-air-sensor-api/src/services/cluster_service.py`

- [ ] **Step 1: 创建 ClusterService — 核心聚类逻辑**

```python
# stranger-air-sensor-api/src/services/cluster_service.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ClusterService — 基于 SSID 指纹 + 信号强度 + 时间窗口的随机 MAC 聚类服务。

核心思路：
1. 每次收到随机 MAC 的 probe，将 (MAC, SSID, signal, channel, timestamp) 记入 Redis
2. 每个随机 MAC 维护一个 SSID 集合（SSID fingerprint）
3. 新随机 MAC 设备出现时，与现有活跃随机 MAC 比较 SSID 集合相似度
4. 如果 SSID 交集 >= MIN_SSID_OVERLAP，信号差 <= MAX_SIGNAL_DELTA
   → 合并到同一个 cluster
"""

import logging
from datetime import datetime
from typing import Optional

import redis

from src.config import REDIS_URL
from src.db.device_database import get_session
from src.models import Device, DeviceCluster

logger = logging.getLogger(__name__)
redis_client = redis.from_url(REDIS_URL)

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
RANDOM_MAC_POOL_KEY = "cluster:random_mac_pool"
MAC_SSID_KEY_PREFIX = "cluster:mac_ssids:"
MAC_SIGNAL_KEY_PREFIX = "cluster:mac_signal:"

MIN_SSID_OVERLAP = 2
MAX_SIGNAL_DELTA = 10
POOL_TTL_SEC = 600


def record_random_mac_probe(mac_address: str, ssid: Optional[str],
                            signal_strength: Optional[int]) -> None:
    """记录一个随机 MAC 的 probe 信息到 Redis（用于后续聚类）。"""
    timestamp = datetime.now().timestamp()

    try:
        redis_client.zadd(RANDOM_MAC_POOL_KEY, {mac_address: timestamp})
        cutoff = timestamp - POOL_TTL_SEC
        redis_client.zremrangebyscore(RANDOM_MAC_POOL_KEY, '-inf', cutoff)

        if ssid:
            key = f"{MAC_SSID_KEY_PREFIX}{mac_address}"
            redis_client.sadd(key, ssid)
            redis_client.expire(key, POOL_TTL_SEC)

        if signal_strength is not None:
            key = f"{MAC_SIGNAL_KEY_PREFIX}{mac_address}"
            redis_client.set(key, str(signal_strength))
            redis_client.expire(key, POOL_TTL_SEC)
    except Exception as e:
        logger.warning(f"Redis cluster record failed: {e}")


def find_matching_cluster(mac_address: str, ssid: Optional[str],
                          signal_strength: Optional[int]) -> Optional[int]:
    """查找是否有现有的聚类可以匹配该随机 MAC 设备。返回 cluster_id 或 None。"""
    try:
        current_ssids_key = f"{MAC_SSID_KEY_PREFIX}{mac_address}"
        current_ssids = redis_client.smembers(current_ssids_key)
        current_ssids_set = {s.decode() if isinstance(s, bytes) else s for s in current_ssids}

        if ssid:
            current_ssids_set.add(ssid)

        if not current_ssids_set:
            return None

        now = datetime.now().timestamp()
        cutoff = now - POOL_TTL_SEC
        active_macs = redis_client.zrangebyscore(RANDOM_MAC_POOL_KEY, cutoff, '+inf')
        active_macs = {m.decode() if isinstance(m, bytes) else m for m in active_macs}
        active_macs.discard(mac_address)

        if not active_macs:
            return None

        current_signal = signal_strength
        if current_signal is None:
            sig_key = f"{MAC_SIGNAL_KEY_PREFIX}{mac_address}"
            sig_val = redis_client.get(sig_key)
            if sig_val:
                current_signal = int(sig_val)

        for other_mac in active_macs:
            other_key = f"{MAC_SSID_KEY_PREFIX}{other_mac}"
            other_ssids = redis_client.smembers(other_key)
            other_ssids_set = {s.decode() if isinstance(s, bytes) else s for s in other_ssids}

            overlap = current_ssids_set & other_ssids_set
            if len(overlap) < MIN_SSID_OVERLAP:
                continue

            if current_signal is not None:
                other_sig_key = f"{MAC_SIGNAL_KEY_PREFIX}{other_mac}"
                other_sig_val = redis_client.get(other_sig_key)
                if other_sig_val:
                    other_signal = int(other_sig_val)
                    if abs(current_signal - other_signal) > MAX_SIGNAL_DELTA:
                        continue

            session = next(get_session())
            try:
                other_device = session.query(Device).filter(
                    Device.mac_address == other_mac
                ).first()
                if other_device and other_device.cluster_id:
                    return other_device.cluster_id
            finally:
                session.close()

        return None
    except Exception as e:
        logger.warning(f"Cluster matching failed: {e}")
        return None


def create_or_join_cluster(device: Device, cluster_id: Optional[int],
                           ssid: Optional[str]) -> Optional[int]:
    """为设备创建新聚类或加入已有聚类。返回 cluster_id。"""
    session = next(get_session())
    try:
        if cluster_id:
            device.cluster_id = cluster_id
            cluster = session.query(DeviceCluster).get(cluster_id)
            if cluster and ssid:
                existing_ssids = set(cluster.ssid_fingerprint.split(",")) if cluster.ssid_fingerprint else set()
                existing_ssids.add(ssid)
                cluster.ssid_fingerprint = ",".join(sorted(existing_ssids))
            session.commit()
            return cluster_id
        else:
            fingerprint = ssid or ""
            cluster = DeviceCluster(
                label=f"聚类-{device.mac_address[:8]}",
                ssid_fingerprint=fingerprint,
            )
            session.add(cluster)
            session.flush()

            device.cluster_id = cluster.id
            session.commit()
            return cluster.id
    except Exception as e:
        session.rollback()
        logger.error(f"Cluster create/join failed: {e}")
        return None
    finally:
        session.close()


def process_random_mac_device(mac_address: str, ssid: Optional[str],
                              signal_strength: Optional[int],
                              device: Device) -> Optional[int]:
    """处理一个随机 MAC 设备的聚类流程。返回 cluster_id。"""
    record_random_mac_probe(mac_address, ssid, signal_strength)

    if device.cluster_id:
        if ssid:
            session = next(get_session())
            try:
                cluster = session.query(DeviceCluster).get(device.cluster_id)
                if cluster:
                    existing = set(cluster.ssid_fingerprint.split(",")) if cluster.ssid_fingerprint else set()
                    existing.add(ssid)
                    cluster.ssid_fingerprint = ",".join(sorted(existing))
                    session.commit()
            except Exception:
                session.rollback()
            finally:
                session.close()
        return device.cluster_id

    matched_cluster_id = find_matching_cluster(mac_address, ssid, signal_strength)
    return create_or_join_cluster(device, matched_cluster_id, ssid)
```

- [ ] **Step 2: 验证 ClusterService 可导入**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "from src.services.cluster_service import process_random_mac_device; print('ClusterService OK')"`
Expected:
  - Exit code: 0
  - Output contains: "ClusterService OK"

- [ ] **Step 3: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/services/cluster_service.py && git commit -m "feat(api): add ClusterService for MAC randomization device clustering"`

---

### Task 3: 集成聚类到 upload_probes — 智能告警

**Depends on:** Task 2
**Files:**
- Modify: `stranger-air-sensor-api/src/api/sensor_routes.py:1-15,144-159`

- [ ] **Step 1: 添加聚类服务导入**
文件: `stranger-air-sensor-api/src/api/sensor_routes.py:15`（在 `from src.models import ...` 之后追加）

```python
from src.services.cluster_service import process_random_mac_device
```

- [ ] **Step 2: 替换陌生人检测逻辑 — 添加聚类 + 智能告警分级**
文件: `stranger-air-sensor-api/src/api/sensor_routes.py:144-159`（替换整个 `# --- Stranger Detection ---` 区块）

```python
                # --- Stranger Detection + Clustering ---
                if is_new_device and not device.is_known:
                    signal = p.get('signal_strength')
                    is_random = device.is_random_mac

                    # For random MAC devices: try clustering
                    cluster_id = None
                    cluster_label = None
                    if is_random:
                        cluster_id = process_random_mac_device(
                            mac_address, ssid, signal, device
                        )
                        if cluster_id:
                            session.flush()
                            cluster = session.query(DeviceCluster).get(cluster_id)
                            if cluster:
                                cluster_label = cluster.label

                    alert = {
                        'mac_address': mac_address,
                        'ssid': ssid,
                        'signal_strength': signal,
                        'channel': p.get('channel'),
                        'is_random_mac': is_random,
                        'cluster_id': cluster_id,
                        'cluster_label': cluster_label,
                        'timestamp': datetime.now().isoformat(),
                    }

                    # Smart alert: different priorities for random vs real MAC
                    if is_random:
                        if cluster_id:
                            logger.info(
                                f"Random MAC clustered: {mac_address} -> {cluster_label} "
                                f"(signal={signal}dBm)"
                            )
                            alert['alert_level'] = 'low'
                            alert['message'] = f'🎲 随机MAC设备（已关联到 {cluster_label}）'
                        else:
                            logger.info(
                                f"New random MAC (unclustered): {mac_address} "
                                f"(signal={signal}dBm)"
                            )
                            alert['alert_level'] = 'medium'
                            alert['message'] = f'🎲 新随机MAC设备 — 可能是手机'
                    else:
                        logger.info(
                            f"Stranger with REAL MAC: {mac_address} "
                            f"(signal={signal}dBm) — HIGH PRIORITY"
                        )
                        alert['alert_level'] = 'high'
                        alert['message'] = f'🚨 真实MAC陌生人设备'

                    stranger_alerts.append(alert)
```

注意：此区块替换了原来的 `# --- Stranger Detection ---` 注释到 `stranger_alerts.append(alert)` 的所有行（约第 144-159 行）。新代码在 `alert` 变量后面添加了 `cluster_id`、`cluster_label`、`alert_level`、`message` 字段，并根据随机/真实 MAC + 是否已聚类，设置不同的告警级别。

- [ ] **Step 3: 验证 API 可启动且无导入错误**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "from src.api.app import app; print('App OK, routes:', [r.rule for r in app.url_map.iter_rules() if 'sensor' in r.rule])"`
Expected:
  - Exit code: 0
  - Output contains: "App OK" and "/api/sensor/probes"

- [ ] **Step 4: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/api/sensor_routes.py && git commit -m "feat(api): integrate clustering into probe upload with smart alert levels"`

---

### Task 4: 添加聚类管理 API 端点

**Depends on:** Task 1
**Files:**
- Modify: `stranger-air-sensor-api/src/api/routes.py:11,326-342`

- [ ] **Step 1: 更新 routes.py 导入 — 添加 DeviceCluster，保留 BLEDevice**
文件: `stranger-air-sensor-api/src/api/routes.py:11`（替换 import 行）

```python
from src.models import Device, Wifi, BeaconPackage, DeviceWifi, BLEDevice, DeviceCluster
```

- [ ] **Step 2: 在 routes.py 的 register_routes 函数末尾追加聚类 API 端点**
文件: `stranger-air-sensor-api/src/api/routes.py`（在 stats 路由定义之后、函数结尾之前追加）

```python

    # ------------------------------------------------------------------
    # Clusters
    # ------------------------------------------------------------------
    @app.route('/api/clusters', methods=['GET'])
    def list_clusters():
        """List all device clusters with member count."""
        session = next(get_session())
        try:
            clusters = session.query(DeviceCluster).order_by(desc(DeviceCluster.update_time)).all()
            result = []
            for c in clusters:
                member_count = session.query(func.count(Device.id)).filter(
                    Device.cluster_id == c.id
                ).scalar()
                result.append({
                    'id': c.id,
                    'label': c.label,
                    'ssid_fingerprint': c.ssid_fingerprint,
                    'signal_min': c.signal_min,
                    'signal_max': c.signal_max,
                    'is_confirmed': c.is_confirmed,
                    'member_count': member_count,
                    'create_time': c.create_time.isoformat() if c.create_time else None,
                    'update_time': c.update_time.isoformat() if c.update_time else None,
                })
            return jsonify(result)
        finally:
            session.close()

    @app.route('/api/clusters/<int:cluster_id>', methods=['GET'])
    def get_cluster(cluster_id):
        """Get cluster details with all member devices."""
        session = next(get_session())
        try:
            cluster = session.query(DeviceCluster).get(cluster_id)
            if not cluster:
                return jsonify({'error': 'Cluster not found'}), 404

            members = session.query(Device).filter(
                Device.cluster_id == cluster_id
            ).order_by(desc(Device.update_time)).all()

            member_list = []
            for d in members:
                first_seen = d.create_time
                last_seen = d.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                member_list.append({
                    'id': d.id,
                    'mac_address': d.mac_address,
                    'is_known': d.is_known,
                    'is_random_mac': d.is_random_mac,
                    'duration_seconds': duration,
                    'first_seen': first_seen.isoformat() if first_seen else None,
                    'last_seen': last_seen.isoformat() if last_seen else None,
                })

            return jsonify({
                'id': cluster.id,
                'label': cluster.label,
                'ssid_fingerprint': cluster.ssid_fingerprint,
                'signal_min': cluster.signal_min,
                'signal_max': cluster.signal_max,
                'is_confirmed': cluster.is_confirmed,
                'members': member_list,
                'member_count': len(member_list),
                'create_time': cluster.create_time.isoformat() if cluster.create_time else None,
                'update_time': cluster.update_time.isoformat() if cluster.update_time else None,
            })
        finally:
            session.close()

    @app.route('/api/clusters/<int:cluster_id>/rename', methods=['POST'])
    def rename_cluster(cluster_id):
        """Rename a cluster."""
        data = request.get_json()
        if not data or 'label' not in data:
            return jsonify({'error': 'Missing label'}), 400
        session = next(get_session())
        try:
            cluster = session.query(DeviceCluster).get(cluster_id)
            if not cluster:
                return jsonify({'error': 'Cluster not found'}), 404
            cluster.label = data['label']
            session.commit()
            return jsonify({'id': cluster.id, 'label': cluster.label})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/clusters/<int:cluster_id>/confirm', methods=['POST'])
    def confirm_cluster(cluster_id):
        """Mark cluster as confirmed (user verified this is one device)."""
        session = next(get_session())
        try:
            cluster = session.query(DeviceCluster).get(cluster_id)
            if not cluster:
                return jsonify({'error': 'Cluster not found'}), 404
            cluster.is_confirmed = True
            session.commit()
            return jsonify({'id': cluster.id, 'is_confirmed': True})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/clusters/<int:cluster_id>/merge', methods=['POST'])
    def merge_cluster(cluster_id):
        """Merge another cluster into this one (move all devices)."""
        data = request.get_json()
        if not data or 'source_cluster_id' not in data:
            return jsonify({'error': 'Missing source_cluster_id'}), 400
        source_id = data['source_cluster_id']
        session = next(get_session())
        try:
            target = session.query(DeviceCluster).get(cluster_id)
            source = session.query(DeviceCluster).get(source_id)
            if not target or not source:
                return jsonify({'error': 'Cluster not found'}), 404

            session.query(Device).filter(Device.cluster_id == source_id).update(
                {Device.cluster_id: cluster_id}
            )
            target_ssids = set(target.ssid_fingerprint.split(",")) if target.ssid_fingerprint else set()
            source_ssids = set(source.ssid_fingerprint.split(",")) if source.ssid_fingerprint else set()
            target.ssid_fingerprint = ",".join(sorted(target_ssids | source_ssids))
            session.delete(source)
            session.commit()
            return jsonify({'merged': True, 'target_id': cluster_id})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
```

- [ ] **Step 3: 验证聚类 API 端点可访问**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && PYTHONPATH=. python3 -c "from src.api.app import app; cluster_routes = [r.rule for r in app.url_map.iter_rules() if 'cluster' in r.rule]; print('Cluster routes:', cluster_routes)"`
Expected:
  - Exit code: 0
  - Output contains: "/api/clusters" and "merge"

- [ ] **Step 4: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/api/routes.py && git commit -m "feat(api): add cluster management endpoints — list, detail, rename, confirm, merge"`

---

### Task 5: 前端 — 设备列表聚类展示 + 智能告警

**Depends on:** Task 3, Task 4
**Files:**
- Modify: `stranger-air-sensor-web/src/types/index.ts`
- Modify: `stranger-air-sensor-web/src/api/client.ts`
- Modify: `stranger-air-sensor-web/src/pages/Devices.tsx`
- Modify: `stranger-air-sensor-web/src/pages/Dashboard.tsx`

- [ ] **Step 1: 扩展前端类型定义 — 添加聚类类型 + cluster_id 字段**
文件: `stranger-air-sensor-web/src/types/index.ts`

给 `Device` 接口添加 `cluster_id` 字段（在 `is_random_mac` 之后）：

```typescript
export interface Device {
  id: number;
  mac_address: string;
  oui_prefix: string | null;
  is_known: boolean;
  is_random_mac: boolean;
  cluster_id: number | null;
  is_online: boolean;
  wifi_count: number;
  duration_seconds: number;
  first_seen: string | null;
  last_seen: string | null;
  create_time: string | null;
  update_time: string | null;
}
```

给 `DeviceDetail` 接口添加 `cluster_id` 字段（在 `is_random_mac` 之后）：

```typescript
export interface DeviceDetail {
  id: number;
  mac_address: string;
  oui_prefix: string | null;
  is_known: boolean;
  is_random_mac: boolean;
  cluster_id: number | null;
  first_seen: string | null;
  last_seen: string | null;
  duration_seconds: number;
  is_online: boolean;
  wifi_count: number;
  connected_wifis: DeviceWifiConnection[];
  create_time: string | null;
  update_time: string | null;
}
```

在文件末尾追加聚类相关类型：

```typescript
export interface DeviceCluster {
  id: number;
  label: string;
  ssid_fingerprint: string;
  signal_min: number | null;
  signal_max: number | null;
  is_confirmed: boolean;
  member_count: number;
  create_time: string | null;
  update_time: string | null;
}

export interface DeviceClusterDetail extends DeviceCluster {
  members: Device[];
}
```

注意：必须保留现有的 `BLEDevice` 接口和 `Stats` 接口不变。

- [ ] **Step 2: 更新 API client — 添加 cluster API 调用**
文件: `stranger-air-sensor-web/src/api/client.ts:1`（替换 import 行以添加新类型）

```typescript
import type { Device, Wifi, BeaconPackage, Association, Stats, TimelineEvent, DeviceDetail, BLEDevice, DeviceCluster, DeviceClusterDetail } from '../types';
```

在 `stranger-air-sensor-web/src/api/client.ts` 的 `api` 对象末尾（`markAllBLEKnown` 之后）追加：

```typescript

  // Clusters
  clusters: () => fetchJSON<DeviceCluster[]>('/api/clusters'),
  cluster: (id: number) => fetchJSON<DeviceClusterDetail>(`/api/clusters/${id}`),
  renameCluster: (id: number, label: string) =>
    postJSON<{ id: number; label: string }>(`/api/clusters/${id}/rename`, { label }),
  confirmCluster: (id: number) =>
    postJSON<{ id: number; is_confirmed: boolean }>(`/api/clusters/${id}/confirm`),
  mergeCluster: (targetId: number, sourceId: number) =>
    postJSON<{ merged: boolean; target_id: number }>(`/api/clusters/${targetId}/merge`, { source_cluster_id: sourceId }),
```

- [ ] **Step 3: 更新 Dashboard 陌生人告警 — 按告警等级区分显示**
文件: `stranger-air-sensor-web/src/pages/Dashboard.tsx:19-43`（替换 useEffect 中的 alert 处理逻辑）

将 alert 解析和 notification 部分替换为：

```typescript
      if (msg.channel !== 'stranger_alert') continue;
      try {
        const alert = typeof msg.data === 'string' ? JSON.parse(msg.data) : msg.data;
        const mac: string = alert.mac_address;
        if (!mac || notifiedMacs.current.has(mac)) continue;
        notifiedMacs.current.add(mac);
        setTimeout(() => notifiedMacs.current.delete(mac), 5 * 60 * 1000);

        const level: string = alert.alert_level || 'medium';
        const messageText: string = alert.message || `新设备 ${mac}`;

        if (level === 'high') {
          notification.error({
            message: '🚨 真实MAC陌生人',
            description: messageText,
            duration: 10,
            placement: 'topRight',
          });
        } else if (level === 'low') {
          notification.info({
            message: '🎲 随机MAC（已关联）',
            description: messageText,
            duration: 4,
            placement: 'topRight',
          });
        } else {
          notification.warning({
            message: '🔍 新随机MAC设备',
            description: messageText,
            duration: 6,
            placement: 'topRight',
          });
        }
```

- [ ] **Step 4: 更新 Devices 页面 — 添加聚类列和随机 MAC 过滤**
文件: `stranger-air-sensor-web/src/pages/Devices.tsx`

修改 FilterMode 类型（第 32 行）：

```typescript
type FilterMode = 'all' | 'online' | 'offline' | 'strangers' | 'known' | 'random_mac';
```

在 useMemo 区块中添加 `randomMacDevices`（在 `strangerDevices` 之后）：

```typescript
const randomMacDevices = useMemo(() => devices.filter(d => d.is_random_mac), [devices]);
```

在 `filtered` useMemo 中添加 random_mac filter（在 `if (filter === 'known')` 之后）：

```typescript
    if (filter === 'random_mac') list = randomMacDevices;
```

在 columns 数组的 identity column 之后（第 131 行 `</Space>` 之后、OUI column 之前），添加聚类列：

```typescript
    {
      title: '聚类',
      key: 'cluster',
      width: 100,
      render: (_, record) => {
        if (!record.is_random_mac) return <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>-</span>;
        if (record.cluster_id) {
          return (
            <Tag color="geekblue" style={{ fontSize: 11 }}>
              🔗 #{record.cluster_id}
            </Tag>
          );
        }
        return <Tag color="default" style={{ fontSize: 11 }}>未聚类</Tag>;
      },
    },
```

在 Segmented 选项中（`strangers` 选项之后）添加随机 MAC 选项：

```typescript
              { label: `随机MAC (${randomMacDevices.length})`, value: 'random_mac' },
```

- [ ] **Step 5: TypeScript 编译验证**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx tsc --noEmit`
Expected:
  - Exit code: 0
  - No output (clean compile)

- [ ] **Step 6: Vite build 验证**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx vite build 2>&1 | tail -5`
Expected:
  - Exit code: 0
  - Output contains: "built in"

- [ ] **Step 7: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-web/src/types/index.ts stranger-air-sensor-web/src/api/client.ts stranger-air-sensor-web/src/pages/Dashboard.tsx stranger-air-sensor-web/src/pages/Devices.tsx && git commit -m "feat(web): add cluster display, smart alert levels, random MAC filter in device list"`

---

### Task 6: Stats 更新 — 添加聚类统计

**Depends on:** Task 4
**Files:**
- Modify: `stranger-air-sensor-api/src/api/routes.py:326-342`（stats 端点）
- Modify: `stranger-air-sensor-web/src/types/index.ts`（Stats 类型）
- Modify: `stranger-air-sensor-web/src/components/StatsCards.tsx`（新增聚类统计卡片）

- [ ] **Step 1: 更新 stats 端点 — 追加聚类计数，保留所有现有字段**
文件: `stranger-air-sensor-api/src/api/routes.py:326-342`（替换 stats 函数中的 return jsonify 部分）

```python
            return jsonify({
                'device_count': session.query(func.count(Device.id)).scalar(),
                'known_count': session.query(func.count(Device.id)).filter(Device.is_known == True).scalar(),
                'stranger_count': session.query(func.count(Device.id)).filter(Device.is_known == False).scalar(),
                'random_mac_count': session.query(func.count(Device.id)).filter(Device.is_random_mac == True).scalar(),
                'clustered_count': session.query(func.count(Device.id)).filter(
                    Device.is_random_mac == True, Device.cluster_id != None
                ).scalar(),
                'cluster_count': session.query(func.count(DeviceCluster.id)).scalar(),
                'wifi_count': session.query(func.count(Wifi.id)).scalar(),
                'beacon_count': session.query(func.count(BeaconPackage.id)).scalar(),
                'association_count': session.query(func.count(DeviceWifi.id)).scalar(),
                'ble_device_count': session.query(func.count(BLEDevice.id)).scalar(),
                'ble_stranger_count': session.query(func.count(BLEDevice.id)).filter(BLEDevice.is_known == False).scalar(),
            })
```

- [ ] **Step 2: 更新前端 Stats 类型 — 追加聚类字段，保留 BLE 字段**
文件: `stranger-air-sensor-web/src/types/index.ts`（替换 Stats 接口）

```typescript
export interface Stats {
  device_count: number;
  known_count: number;
  stranger_count: number;
  random_mac_count: number;
  clustered_count: number;
  cluster_count: number;
  wifi_count: number;
  beacon_count: number;
  association_count: number;
  ble_device_count: number;
  ble_stranger_count: number;
}
```

- [ ] **Step 3: 更新 StatsCards — 添加聚类统计卡片**
文件: `stranger-air-sensor-web/src/components/StatsCards.tsx`（替换 cards 数组，保留 ApiOutlined）

```typescript
const cards = [
  { key: 'device_count' as const, label: '检测设备', icon: DesktopOutlined, color: '#1677ff' },
  { key: 'known_count' as const, label: '已知设备', icon: SafetyCertificateOutlined, color: '#52c41a' },
  { key: 'stranger_count' as const, label: '陌生人', icon: TeamOutlined, color: '#fa8c16' },
  { key: 'cluster_count' as const, label: '聚类', icon: LinkOutlined, color: '#13c2c2' },
  { key: 'wifi_count' as const, label: 'WiFi AP', icon: WifiOutlined, color: '#722ed1' },
  { key: 'ble_device_count' as const, label: 'BLE 设备', icon: ApiOutlined, color: '#1890ff' },
];
```

- [ ] **Step 4: TypeScript 编译 + Vite build 验证**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx tsc --noEmit && npx vite build 2>&1 | tail -5`
Expected:
  - Exit code: 0
  - Output contains: "built in"

- [ ] **Step 5: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/api/routes.py stranger-air-sensor-web/src/types/index.ts stranger-air-sensor-web/src/components/StatsCards.tsx && git commit -m "feat: add cluster stats to API and frontend StatsCards"`
