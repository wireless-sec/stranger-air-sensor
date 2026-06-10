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
