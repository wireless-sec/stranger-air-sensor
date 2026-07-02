# stranger-air-sensor-api/src/services/mac_reconciliation_service.py
# -*- coding: utf-8 -*-
"""
MacReconciliationService — 随机 MAC 的概率化虚拟设备合并。

相对旧 cluster_service（仅 SSID 交集 ≥2 + 信号差硬阈值）的改进：
- 多特征加权相似度：IE 指纹(0.5) + 序列号连续性(0.25) + SSID Jaccard(0.15) + 信号邻近(0.1)
- 每次 MAC→聚类关联记录置信度；轮换次数累计
- 聚类级 is_known 传播到新成员 MAC（自家轮换手机不再被当陌生人）
"""
import logging
import os
from datetime import datetime
from typing import Optional

import redis
from sqlalchemy.orm import Session

from src.config import REDIS_URL
from src.models import Device, DeviceCluster
from src.sensor.mac_features import seq_continuity_score

logger = logging.getLogger(__name__)
redis_client = redis.from_url(REDIS_URL)

# 阈值与权重（环境变量可调）
ACTIVE_POOL_KEY = "recon:active_macs"
FEAT_PREFIX = "recon:mac:"
SSID_PREFIX = "recon:ssids:"
WINDOW_TTL_SEC = int(os.getenv("SAS_RECON_WINDOW_SEC", "600"))
MERGE_THRESHOLD = float(os.getenv("SAS_RECON_MERGE_THRESHOLD", "0.6"))
W_IE = float(os.getenv("SAS_RECON_W_IE", "0.5"))
W_SEQ = float(os.getenv("SAS_RECON_W_SEQ", "0.25"))
W_SSID = float(os.getenv("SAS_RECON_W_SSID", "0.15"))
W_SIG = float(os.getenv("SAS_RECON_W_SIG", "0.1"))


def _ssid_jaccard(a: set, b: set) -> float:
    if not a and not b:
        return 0.0
    inter = len(a & b)
    union = len(a | b)
    return inter / union if union else 0.0


def compute_similarity(self_feats: dict, other_feats: dict) -> float:
    """
    计算两个随机 MAC 特征向量的相似度（0..1）。特征 dict 含：
    ie_fingerprint, ssid_set, last_seq, last_signal, last_ts。
    """
    # IE 指纹：精确匹配才计满分（跨轮换稳定，最强锚点）
    ie = 1.0 if (self_feats.get("ie_fingerprint") and
                 self_feats["ie_fingerprint"] == other_feats.get("ie_fingerprint")) else 0.0
    seq = seq_continuity_score(self_feats.get("last_seq"), other_feats.get("last_seq"))
    ssid = _ssid_jaccard(self_feats.get("ssid_set", set()), other_feats.get("ssid_set", set()))
    a = self_feats.get("last_signal")
    b = other_feats.get("last_signal")
    sig = (1 - min(abs(a - b) / 30.0, 1.0)) if (a is not None and b is not None) else 0.0
    return W_IE * ie + W_SEQ * seq + W_SSID * ssid + W_SIG * sig


def _record_features(mac: str, ssid: Optional[str], signal: Optional[int],
                     ie_fingerprint: Optional[str], vendor_ouis, seq: Optional[int],
                     now_ts: float) -> dict:
    """把本 MAC 特征写入 Redis 时间窗，返回当前特征快照供比对。"""
    redis_client.zadd(ACTIVE_POOL_KEY, {mac: now_ts})
    redis_client.zremrangebyscore(ACTIVE_POOL_KEY, '-inf', now_ts - WINDOW_TTL_SEC)
    key = f"{FEAT_PREFIX}{mac}"
    if ie_fingerprint:
        redis_client.hset(key, "ie_fingerprint", ie_fingerprint)
    if signal is not None:
        redis_client.hset(key, "last_signal", str(signal))
    if seq is not None:
        redis_client.hset(key, "last_seq", str(seq))
    redis_client.hsetnx(key, "first_ts", str(now_ts))
    redis_client.hset(key, "last_ts", str(now_ts))
    redis_client.expire(key, WINDOW_TTL_SEC)
    if ssid:
        sk = f"{SSID_PREFIX}{mac}"
        redis_client.sadd(sk, ssid)
        redis_client.expire(sk, WINDOW_TTL_SEC)

    snap = redis_client.hgetall(key)
    ssids = {s.decode() if isinstance(s, bytes) else s
             for s in redis_client.smembers(f"{SSID_PREFIX}{mac}")}
    def g(k):
        v = snap.get(k.encode() if isinstance(k, str) else k)
        if v is None:
            return None
        return v.decode() if isinstance(v, bytes) else v
    return {
        "ie_fingerprint": g("ie_fingerprint"),
        "last_signal": int(g("last_signal")) if g("last_signal") else None,
        "last_seq": int(g("last_seq")) if g("last_seq") else None,
        "last_ts": float(g("last_ts")) if g("last_ts") else None,
        "ssid_set": ssids,
    }


def reconcile_random_mac(session: Session, device: Device, mac: str,
                         ssid: Optional[str], signal: Optional[int],
                         ie_fingerprint: Optional[str], vendor_ouis: list,
                         seq: Optional[int], now: Optional[datetime] = None
                         ) -> tuple:
    """
    对一个随机 MAC 做虚拟设备对齐。返回 (cluster_id, confidence)。
    若 device 已属某聚类 → 增强该聚类（更新 IE/seq/置信度）。
    否则与时间窗内活跃随机 MAC 比相似度，超阈值并入最佳，否则新建。
    """
    if now is None:
        now = datetime.now()
    now_ts = now.timestamp()

    self_feats = _record_features(mac, ssid, signal, ie_fingerprint, vendor_ouis, seq, now_ts)

    # 已有聚类 → 增强
    if device.cluster_id:
        cluster = session.query(DeviceCluster).get(device.cluster_id)
        if cluster:
            _reinforce_cluster(cluster, self_feats, vendor_ouis, seq)
            if cluster.is_known and not device.is_known:
                device.is_known = True   # 传播：已知聚类的新 MAC 继承
            return cluster.id, cluster.confidence

    # 与活跃随机 MAC 比相似度
    cutoff = now_ts - WINDOW_TTL_SEC
    others = [m.decode() if isinstance(m, bytes) else m
              for m in redis_client.zrangebyscore(ACTIVE_POOL_KEY, cutoff, '+inf')]
    others = [m for m in others if m != mac]

    best_id, best_score = None, 0.0
    for other_mac in others:
        other_snap = _record_features(other_mac, None, None, None, [], None, now_ts)  # 仅读取
        score = compute_similarity(self_feats, other_snap)
        if score > best_score:
            # 找到 other 所属聚类
            other_dev = session.query(Device).filter(Device.mac_address == other_mac).first()
            if other_dev and other_dev.cluster_id:
                best_id, best_score = other_dev.cluster_id, score

    if best_id is not None and best_score >= MERGE_THRESHOLD:
        cluster = session.query(DeviceCluster).get(best_id)
        if cluster:
            _join_cluster(session, cluster, device, self_feats, vendor_ouis, seq, best_score)
            return cluster.id, cluster.confidence

    # 新建虚拟设备
    cluster = DeviceCluster(
        label=f"虚拟设备-{mac[:8]}",
        ssid_fingerprint=ssid or "",
        ie_fingerprint=ie_fingerprint,
        vendor_guess=vendor_ouis[0] if vendor_ouis else None,
        confidence=1.0,
        last_sequence_number=seq,
        rotation_count=1,
    )
    session.add(cluster)
    session.flush()
    device.cluster_id = cluster.id
    return cluster.id, 1.0


def _reinforce_cluster(cluster: DeviceCluster, feats: dict, vendor_ouis, seq) -> None:
    """成员再次出现：补全缺失的 IE 指纹/序列号，置信度温和上调。"""
    if not cluster.ie_fingerprint and feats.get("ie_fingerprint"):
        cluster.ie_fingerprint = feats["ie_fingerprint"]
    if not cluster.vendor_guess and vendor_ouis:
        cluster.vendor_guess = vendor_ouis[0]
    if seq is not None:
        cluster.last_sequence_number = seq
    cluster.confidence = min(1.0, (cluster.confidence or 1.0) * 0.5 + 0.5)


def _join_cluster(session: Session, cluster: DeviceCluster, device: Device,
                  feats: dict, vendor_ouis, seq, score: float) -> None:
    """把 device 并入已存在聚类：记录置信度、累计轮换、传播 is_known。"""
    device.cluster_id = cluster.id
    # 置信度：旧聚类置信度与匹配置信度的加权
    cluster.confidence = round((cluster.confidence or 1.0) * 0.6 + score * 0.4, 3)
    if not cluster.ie_fingerprint and feats.get("ie_fingerprint"):
        cluster.ie_fingerprint = feats["ie_fingerprint"]
    if seq is not None:
        cluster.last_sequence_number = seq
    if vendor_ouis and not cluster.vendor_guess:
        cluster.vendor_guess = vendor_ouis[0]
    cluster.rotation_count = (cluster.rotation_count or 1) + 1
    if cluster.is_known and not device.is_known:
        device.is_known = True
