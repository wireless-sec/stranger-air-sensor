# Random-MAC Reconciliation v3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 把随机 MAC 的识别与"兼容"做到接近 SOTA：① 传感器侧补齐 **Probe Request 的 IE 指纹 + 802.11 序列号**（当前全被丢弃），并修复按 MAC 去重导致 SSID 指纹丢失的 bug；② API 侧用 **多特征概率相似度**（IE 指纹 / 序列号连续性 / SSID Jaccard / 信号邻近）替代当前"SSID 交集 ≥2"的硬阈值聚类，给每个 MAC→聚类关联打 **置信度**，并把"已知"状态在 MAC 轮换时**传播**，让轮换 MAC 的自家手机不再被当成陌生人。

**研究依据（公开学术方法，用于本系统在已授权监测的空气/自有网络上做存在性监控）:**
- IE 指纹是去随机化的首要手段 —— Probe Request 的 Information Element（supported rates、能力位、厂商专属 IE 如 Apple OUI）的 ID/长度/顺序构成跨 MAC 轮换仍稳定的指纹（arXiv 2408.01578 "MAC De-Randomization using Multi-Channel Sniffers and IE Fingerprinting", 2024；Bleach, Ad Hoc Networks 2024；Seville "De-Randomization using Fingerprints and RSSI"）。
- 802.11 序列控制字段单调递增，MAC 轮换时计数器常继续 → 可关联同一物理设备的连续假名（Rye & Levin, PoPETs 2017；Vanhoef et al. INRIA/HAL）。
- iOS 14+ 全 46 位随机、按网络发现轮换；Android 10+ 扫描期随机、默认"非持久"按 SSID/会话轮换；随机 MAC 固定 **L 位(locally administered)=1、单播位=0**（RFC 9724, 2025；Android Open Source "MAC randomization behavior"）。

**Architecture:** 传感器 `parse_probe` 新增 IE 指纹哈希 + 序列号 + 随机化置信度，去重键改为 `(mac, ssid)` 保住 SSID 指纹 → 上传到 `/api/sensor/probes` → `MacReconciliationService.reconcile_random_mac()` 在 Redis 时间窗里把新随机 MAC 与活跃随机 MAC 做**加权相似度**比对：`0.5·IE 指纹 + 0.25·序列号连续性 + 0.15·SSID Jaccard + 0.1·信号邻近`，超过阈值则并入同一 `DeviceCluster`（虚拟设备），记录**置信度**与**轮换次数**；命中已知聚类则把 `is_known` 传播到新 MAC。聚类暴露置信度 / IE 指纹 / 厂商猜测 / 轮换数；提供"标记聚类已知"端点（传播到全部成员 MAC）。

**Tech Stack:** Python 3.12, scapy 2.5.0（传感器解析 Dot11Elt / `Dot11.SC`）, Flask 3.0.3, SQLAlchemy 2.0.30, Alembic 1.13.1, Redis 5.0.7, pytest 8.2.2, React 19 + Ant Design 6 + TypeScript 5

**Privacy note:** 本方案用于**操作者已授权监测的空气/自有网络**（家用存在性感知）。去随机化目的在于把自家及可见邻近设备 reconcil 成稳定"虚拟设备"，方法均为公开发表的学术/工业技术。不得用于未授权跟踪他人。

**Risks:**
- Task 1 改 scapy 解析（`Dot11Elt` 链遍历、`Dot11.SC`） → 缓解：把指纹/序列号/随机判定抽成可单测的纯函数，包一层 scapy 胶水；解析失败一律降级为现有字段（向后兼容）。
- 新增探针字段对旧 API 向后兼容 → 缓解：API 用 `.get()` 读取，未知字段忽略。
- 概率聚类可能误并 → 缓解：设 `MERGE_THRESHOLD`（默认 0.6）+ 置信度记录 + 用户可手动拆分（现有 cluster merge 已有；新增不削弱）。
- 替换 `process_random_mac_device` 调用点属行为变更 → 缓解：保留旧 service 文件不删，仅切换调用；先单测新服务。

---

### Task 1: 传感器补齐 IE 指纹 + 序列号 + 随机化置信度 + 修复去重

**Depends on:** None
**Files:**
- Modify: `stranger-air-sensor-api/src/sensor/wifi_sensor.py:141-153, 205-248`（解析与去重）
- Create: `stranger-air-sensor-api/src/sensor/mac_features.py`（纯函数 + scapy 胶水）
- Create: `stranger-air-sensor-api/tests/unit/test_mac_features.py`

- [ ] **Step 1: 创建 mac_features.py — IE 指纹签名 / 序列号 / 随机化判定，纯函数优先于 scapy 胶水**

```python
# stranger-air-sensor-api/src/sensor/mac_features.py
# -*- coding: utf-8 -*-
"""
Probe Request 特征抽取 —— 用于对抗 MAC 随机化的稳定指纹。

把"构造指纹/判定"逻辑写成纯函数（可单测），把 scapy 包遍历隔离在薄胶水里，
解析失败一律回退到空值，保证传感器向后兼容。
"""
import hashlib
from typing import Iterable, Optional, Tuple

VENDOR_IE_ID = 221  # 0xDD Tagged Parameter: Vendor Specific


def build_ie_signature(ie_items: Iterable[Tuple[int, bytes]]) -> str:
    """
    由 (id, info_bytes) 序列构造 IE 签名字符串。

    非厂商 IE 用 "id:len"（内容可能被随机化，长度与顺序更稳定）；
    厂商 IE(221) 用 "id:oui_hex"（OUI 高度可识别且跨轮换稳定）。
    返回原始签名（便于阅读/调试）；调用方再做 hash。
    """
    parts = []
    for ie_id, info in ie_items:
        if ie_id == VENDOR_IE_ID and len(info) >= 3:
            oui = info[:3].hex()
            parts.append(f"{ie_id}:{oui}")
        else:
            parts.append(f"{ie_id}:{len(info)}")
    return "|".join(parts)


def ie_signature_hash(ie_items: Iterable[Tuple[int, bytes]]) -> str:
    """IE 指纹的稳定哈希（sha1，前 16 字符），作为虚拟设备的强锚点。"""
    return hashlib.sha1(build_ie_signature(ie_items).encode("utf-8")).hexdigest()[:16]


def vendor_ouis_from_ies(ie_items: Iterable[Tuple[int, bytes]]) -> list:
    """提取所有厂商 IE 的 OUI（去重保序），用于厂商猜测。"""
    ouis = []
    seen = set()
    for ie_id, info in ie_items:
        if ie_id == VENDOR_IE_ID and len(info) >= 3:
            oui = info[:3].hex()
            if oui not in seen:
                seen.add(oui)
                ouis.append(oui)
    return ouis


def refine_random_mac(mac_address: str) -> Tuple[bool, str]:
    """
    精细化随机 MAC 判定。返回 (is_random, confidence)。

    依据 RFC 9724 / Android：随机 MAC = 第 1 字节 locally-administered 位(L, 0x02)=1
    且 单播/多播 位(MC, 0x01)=0，即 first & 0x03 == 0x02。
    """
    try:
        first = int(mac_address.split(":")[0], 16)
    except (ValueError, IndexError):
        return False, "unknown"
    bits = first & 0x03
    if bits == 0x02:           # L=1, MC=0 —— 标准随机 MAC
        return True, "high"
    if bits & 0x02:            # L=1 但 MC=1 —— 异常，按随机处理但置信低
        return True, "medium"
    return False, "high"       # L=0 —— 真实/通用 MAC


def seq_continuity_score(self_seq: Optional[int], other_seq: Optional[int]) -> float:
    """
    802.11 序列号连续性评分（other 为更早出现的候选）。
    同一发射机的序列号单调递增；若 self_seq 略大于 other_seq（模 4096，合理帧差内）→ 高分。
    """
    if self_seq is None or other_seq is None:
        return 0.0
    delta = (self_seq - other_seq) % 4096
    if delta == 0:
        return 0.5            # 相同，弱证据
    if 1 <= delta <= 512:     # 合理帧差，强证据：同一设备继续发送
        return 0.8
    return 0.0                # 不连续，证据弱


# --- scapy 胶水（仅此处依赖 scapy；失败回退 None）---
def extract_probe_features(packet) -> dict:
    """从 scapy 包抽取 IE 列表、序列号。任何异常返回空，保证不中断采集。"""
    features = {"ie_items": [], "sequence_number": None}
    try:
        from scapy.layers.dot11 import Dot11, Dot11Elt
        # IE 链遍历
        if packet.haslayer(Dot11Elt):
            elt = packet[Dot11Elt]
            while isinstance(elt, Dot11Elt):
                info = bytes(elt.info) if elt.info else b""
                features["ie_items"].append((int(elt.ID), info))
                elt = elt.payload
        # 序列号：Dot11.SC 为 16 位（4 位分片 + 12 位序列），取高 12 位
        if packet.haslayer(Dot11):
            sc = packet[Dot11].SC
            features["sequence_number"] = int(sc) >> 4
    except Exception:
        pass
    return features
```

- [ ] **Step 2: 在 parse_probe 中接入新特征，并在 packet_handler 旁补一个兼容入口**
文件: `stranger-air-sensor-api/src/sensor/wifi_sensor.py:205-231`（替换 `_is_random_mac` 与 `parse_probe`）

```python
# 替换 stranger-air-sensor-api/src/sensor/wifi_sensor.py:205-231 的 _is_random_mac + parse_probe
from src.sensor.mac_features import (
    extract_probe_features, ie_signature_hash, refine_random_mac,
    vendor_ouis_from_ies,
)


def parse_probe(packet) -> Optional[Dict]:
    """Parse a Probe Request frame into a dict for upload."""
    try:
        mac_address = packet[Dot11].addr2
        if not mac_address:
            return None
        ssid = get_ssid(packet)
        meta = extract_radiotap_info(packet)
        feats = extract_probe_features(packet)
        is_random, rand_conf = refine_random_mac(mac_address)
        return {
            "mac_address": mac_address,
            "ssid": ssid,
            "signal_strength": meta["signal_strength"],
            "channel": meta["channel"],
            "is_random_mac": is_random,
            "randomization_confidence": rand_conf,
            # 对抗随机化的稳定指纹（仅当 IE 存在时非空）
            "ie_fingerprint": ie_signature_hash(feats["ie_items"]) if feats["ie_items"] else None,
            "vendor_ouis": vendor_ouis_from_ies(feats["ie_items"]),
            "sequence_number": feats["sequence_number"],
        }
    except Exception as e:
        logger.debug(f"Failed to parse probe: {e}")
        return None
```

- [ ] **Step 3: 修复 _dedup_probes — 按 (mac, ssid) 去重，保住 SSID 指纹**
文件: `stranger-air-sensor-api/src/sensor/wifi_sensor.py:263-268`

```python
# 替换 stranger-air-sensor-api/src/sensor/wifi_sensor.py:263-268 的 _dedup_probes
def _dedup_probes(probes: List[Dict]) -> List[Dict]:
    """
    按 (mac_address, ssid) 去重，保留最新。
    旧实现只按 mac 去重，会丢掉同一 MAC 探测多个 SSID 的帧，
    直接削弱下游 SSID 指纹聚类。改为 (mac, ssid) 后保留 SSID 多样性。
    """
    seen = {}
    for p in probes:
        key = (p.get("mac_address"), p.get("ssid"))
        seen[key] = p
    return list(seen.values())
```

- [ ] **Step 4: 创建纯函数单元测试 — IE 签名 / 随机判定 / 序列连续性**

```python
# stranger-air-sensor-api/tests/unit/test_mac_features.py
# -*- coding: utf-8 -*-
from src.sensor.mac_features import (
    build_ie_signature, ie_signature_hash, vendor_ouis_from_ies,
    refine_random_mac, seq_continuity_score,
)


def test_ie_signature_vendor_uses_oui():
    # 厂商 IE(221) + Apple-ish OUI
    sig = build_ie_signature([(0, b"Home"), (221, b"\x00\x17\xf2\x07\x10"), (1, b"\x82\x84")])
    assert "221:0017f2" in sig          # 厂商 IE 用 OUI
    assert "0:4" in sig and "1:2" in sig  # 普通 IE 用 id:len


def test_ie_signature_hash_is_stable_and_short():
    ies = [(0, b"X"), (50, b"\x01"), (221, b"\x00\x17\xf2\x09")]
    assert ie_signature_hash(ies) == ie_signature_hash(ies)
    assert len(ie_signature_hash(ies)) == 16


def test_vendor_ouis_dedup_preserves_order():
    ouis = vendor_ouis_from_ies([(221, b"\x00\x17\xf2\x01"), (221, b"\x00\x03\x7f\x02"), (221, b"\x00\x17\xf2\x03")])
    assert ouis == ["0017f2", "00037f"]


def test_refine_random_mac_classifies_per_rfc9724():
    assert refine_random_mac("02:00:00:00:00:01") == (True, "high")    # L=1,MC=0
    assert refine_random_mac("03:11:22:33:44:55") == (True, "medium")  # L=1,MC=1（异常）
    assert refine_random_mac("dc:a6:32:11:22:33") == (False, "high")   # L=0 真实


def test_seq_continuity_scores_monotonic_gap():
    assert seq_continuity_score(1050, 1000) == 0.8     # 合理帧差 → 强
    assert seq_continuity_score(1000, 1000) == 0.5     # 相同 → 弱
    assert seq_continuity_score(100, 2000) == 0.0      # 大帧差（非回绕邻接）→ 无
    assert seq_continuity_score(None, 10) == 0.0       # 缺失 → 无证据
```

- [ ] **Step 5: 验证传感器特征单测**
Run: `cd stranger-air-sensor-api && python -m pytest tests/unit/test_mac_features.py -q`
Expected:
  - Exit code: 0
  - Output contains: "5 passed"

- [ ] **Step 6: 提交**
Run: `git add stranger-air-sensor-api/src/sensor/mac_features.py stranger-air-sensor-api/src/sensor/wifi_sensor.py stranger-air-sensor-api/tests/unit/test_mac_features.py && git commit -m "feat(sensor): capture probe IE fingerprint, sequence number, refine random-MAC detection; fix probe dedup"`

---

### Task 2: DeviceCluster 扩展虚拟设备字段 + Migration 011

**Depends on:** None（独立于 Task 1；API 读取新字段用 .get）
**Files:**
- Create: `stranger-air-sensor-api/alembic/versions/011_add_virtual_device_fields.py`
- Modify: `stranger-air-sensor-api/src/models/device_cluster.py:13-25`

- [ ] **Step 1: 创建迁移 011 — DeviceCluster 增加虚拟设备所需字段**

```python
# stranger-air-sensor-api/alembic/versions/011_add_virtual_device_fields.py
"""add virtual-device reconciliation fields to device_clusters

Revision ID: 011
Revises: 010
Create Date: 2026-06-16
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '011'
down_revision: Union[str, None] = '010'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('device_clusters', sa.Column('ie_fingerprint', sa.Text(), nullable=True))
    op.add_column('device_clusters', sa.Column('vendor_guess', sa.String(64), nullable=True))
    op.add_column('device_clusters', sa.Column('confidence', sa.Float(), nullable=False, server_default='1.0'))
    op.add_column('device_clusters', sa.Column('is_known', sa.Boolean(), nullable=False, server_default=sa.text('false')))
    op.add_column('device_clusters', sa.Column('last_sequence_number', sa.Integer(), nullable=True))
    op.add_column('device_clusters', sa.Column('rotation_count', sa.Integer(), nullable=False, server_default='1'))


def downgrade() -> None:
    for col in ('rotation_count', 'last_sequence_number', 'is_known', 'confidence', 'vendor_guess', 'ie_fingerprint'):
        op.drop_column('device_clusters', col)
```

- [ ] **Step 2: 扩展 DeviceCluster 模型 — 虚拟设备身份与置信度**
文件: `stranger-air-sensor-api/src/models/device_cluster.py:13-25`

```python
# 替换 stranger-air-sensor-api/src/models/device_cluster.py:7-25（含 import 与类定义）
from typing import Optional

from sqlalchemy import Integer, String, Text, Boolean, Float
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class DeviceCluster(Base, TimestampMixin):
    """一组被认为来自同一物理设备的随机 MAC 设备（虚拟设备）。"""
    __tablename__ = "device_clusters"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    label: Mapped[str] = mapped_column(String(100), nullable=False, default="未命名聚类")
    ssid_fingerprint: Mapped[str] = mapped_column(Text, nullable=False, default="")
    signal_min: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    signal_max: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    is_confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # --- v3：虚拟设备身份与置信度 ---
    # 跨 MAC 轮换仍稳定的 IE 指纹哈希（强锚点）
    ie_fingerprint: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # 厂商猜测（来自厂商 IE OUI / 成员 OUI）
    vendor_guess: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    # 该聚类"确为单一物理设备"的置信度 0..1
    confidence: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    # 聚类级已知：标记后传播到所有成员 MAC（含未来轮换的新 MAC）
    is_known: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # 最近一次序列号（用于序列连续性比对）
    last_sequence_number: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # 观察到的不同 MAC 数（轮换次数）
    rotation_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
```

- [ ] **Step 3: 应用迁移并验证**
Run: `cd stranger-air-sensor-api && alembic upgrade head`
Expected:
  - Exit code: 0
  - Output contains: "Running upgrade 010 -> 011"

Run: `cd stranger-air-sensor-api && python -c "from src.models import DeviceCluster; print(DeviceCluster.ie_fingerprint.name, DeviceCluster.confidence.name, DeviceCluster.rotation_count.name)"`
Expected:
  - Exit code: 0
  - Output contains: "ie_fingerprint confidence rotation_count"

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-api/alembic/versions/011_add_virtual_device_fields.py stranger-air-sensor-api/src/models/device_cluster.py && git commit -m "feat(api): add virtual-device identity/confidence fields to DeviceCluster"`

---

### Task 3: MacReconciliationService — 多特征概率聚类 + 置信度 + 已知传播

**Depends on:** Task 2
**Files:**
- Create: `stranger-air-sensor-api/src/services/mac_reconciliation_service.py`
- Create: `stranger-air-sensor-api/tests/unit/test_reconciliation.py`

- [ ] **Step 1: 创建 MacReconciliationService — 替代硬阈值，按加权相似度合并并记录置信度**

```python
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
```

- [ ] **Step 2: 创建纯函数单测 — 相似度 / SSID Jaccard / 置信度合并逻辑**

```python
# stranger-air-sensor-api/tests/unit/test_reconciliation.py
# -*- coding: utf-8 -*-
from src.services.mac_reconciliation_service import compute_similarity, _ssid_jaccard


def test_ssid_jaccard_basic():
    assert _ssid_jaccard({"a", "b"}, {"b", "c"}) == 1 / 3
    assert _ssid_jaccard(set(), set()) == 0.0
    assert _ssid_jaccard({"a"}, {"a"}) == 1.0


def test_ie_exact_match_dominates_similarity():
    a = {"ie_fingerprint": "abc123", "ssid_set": set(), "last_seq": None, "last_signal": None}
    b = {"ie_fingerprint": "abc123", "ssid_set": set(), "last_seq": None, "last_signal": None}
    # IE 权重 0.5 → 至少 0.5
    assert compute_similarity(a, b) >= 0.5


def test_no_ie_match_caps_similarity_below_ie_weight():
    a = {"ie_fingerprint": "abc123", "ssid_set": {"x"}, "last_seq": 1005, "last_signal": -60}
    b = {"ie_fingerprint": "zzzzzz", "ssid_set": {"x"}, "last_seq": 1000, "last_signal": -58}
    score = compute_similarity(a, b)
    # IE=0；seq≈0.8*0.25=0.2；ssid=1*0.15=0.15；sig≈(1-2/30)*0.1≈0.093 → ~0.44
    assert 0.3 < score < 0.5


def test_missing_features_yield_zero_similarity():
    a = {"ie_fingerprint": None, "ssid_set": set(), "last_seq": None, "last_signal": None}
    b = {"ie_fingerprint": None, "ssid_set": set(), "last_seq": None, "last_signal": None}
    assert compute_similarity(a, b) == 0.0
```

- [ ] **Step 3: 验证聚类相似度单测**
Run: `cd stranger-air-sensor-api && python -m pytest tests/unit/test_reconciliation.py -q`
Expected:
  - Exit code: 0
  - Output contains: "4 passed"

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-api/src/services/mac_reconciliation_service.py stranger-air-sensor-api/tests/unit/test_reconciliation.py && git commit -m "feat(api): add MacReconciliationService with multi-feature probabilistic clustering and known propagation"`

---

### Task 4: 把 upload_probes 的随机 MAC 处理切换到 ReconciliationService

**Depends on:** Task 1, Task 2, Task 3
**Files:**
- Modify: `stranger-air-sensor-api/src/api/sensor_routes.py:16, 171-188`（聚类调用块）

- [ ] **Step 1: 切换导入 — 用 reconciliation 服务替代旧 cluster 调用**
文件: `stranger-air-sensor-api/src/api/sensor_routes.py:16`

```python
# 替换 stranger-air-sensor-api/src/api/sensor_routes.py:16
from src.services.mac_reconciliation_service import reconcile_random_mac
```

- [ ] **Step 2: 替换随机 MAC 聚类块 — 传入新特征，取回置信度，并把置信度挂到告警 payload**
文件: `stranger-air-sensor-api/src/api/sensor_routes.py:171-188`（"--- 随机 MAC 聚类 ---" 块；若已应用 v2 计划则在 detect 调用前的聚类块）

```python
# 替换随机 MAC 聚类块（含 cluster_id/cluster_label 计算）
                cluster_id = None
                cluster_label = None
                cluster_confidence = None
                if device.is_random_mac:
                    cluster_id, cluster_confidence = reconcile_random_mac(
                        session, device, mac_address, ssid, sig,
                        p.get("ie_fingerprint"), p.get("vendor_ouis") or [],
                        p.get("sequence_number"),
                    )
                    if cluster_id:
                        session.flush()
                        cluster = session.query(DeviceCluster).get(cluster_id)
                        if cluster:
                            cluster_label = cluster.label
                            cluster_confidence = cluster.confidence
```

> 集成说明：本块产出的 `cluster_id` / `cluster_label` / 新增 `cluster_confidence`
> 供后续告警判定使用。若已实施"陌生人检测 v2"计划，把 `cluster_confidence` 作为
> `detect_stranger(..., cluster_confidence=cluster_confidence)` 传入；`compute_risk_score`
> 可在高置信多成员聚类时进一步降权（已知轮换手机模式）。

- [ ] **Step 3: 验证路由可导入**
Run: `cd stranger-air-sensor-api && python -c "from src.api.sensor_routes import register_sensor_routes; print('ok')"`
Expected:
  - Exit code: 0
  - Output contains: "ok"

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-api/src/api/sensor_routes.py && git commit -m "feat(api): wire probe upload to MacReconciliationService and propagate cluster confidence"`

---

### Task 5: 聚类 API 暴露置信度/指纹/轮换数 + 标记聚类已知（传播成员）

**Depends on:** Task 2
**Files:**
- Modify: `stranger-air-sensor-api/src/api/routes.py:522-547`（list_clusters 序列化）与 `:591-626`（新增 mark_cluster_known）
- Create: `stranger-air-sensor-api/tests/integration/test_cluster_known.py`

- [ ] **Step 1: 在 list_clusters / get_cluster 序列化中加入新字段**
文件: `stranger-air-sensor-api/src/api/routes.py:533-543`（list_clusters 的 result.append）

```python
# 替换 stranger-air-sensor-api/src/api/routes.py:533-543 的 result.append({...})
                result.append({
                    'id': c.id,
                    'label': c.label,
                    'ssid_fingerprint': c.ssid_fingerprint,
                    'ie_fingerprint': c.ie_fingerprint,
                    'vendor_guess': c.vendor_guess,
                    'confidence': c.confidence,
                    'is_known': c.is_known,
                    'rotation_count': c.rotation_count,
                    'signal_min': c.signal_min,
                    'signal_max': c.signal_max,
                    'is_confirmed': c.is_confirmed,
                    'member_count': member_count,
                    'create_time': c.create_time.isoformat() if c.create_time else None,
                    'update_time': c.update_time.isoformat() if c.update_time else None,
                })
```

文件: `stranger-air-sensor-api/src/api/routes.py:576-587`（get_cluster 返回的 dict）

```python
# 在 get_cluster 返回 dict 中追加新字段（紧邻 ssid_fingerprint 之后）
            return jsonify({
                'id': cluster.id,
                'label': cluster.label,
                'ssid_fingerprint': cluster.ssid_fingerprint,
                'ie_fingerprint': cluster.ie_fingerprint,
                'vendor_guess': cluster.vendor_guess,
                'confidence': cluster.confidence,
                'is_known': cluster.is_known,
                'rotation_count': cluster.rotation_count,
                'last_sequence_number': cluster.last_sequence_number,
                'signal_min': cluster.signal_min,
                'signal_max': cluster.signal_max,
                'is_confirmed': cluster.is_confirmed,
                'members': member_list,
                'member_count': len(member_list),
                'create_time': cluster.create_time.isoformat() if cluster.create_time else None,
                'update_time': cluster.update_time.isoformat() if cluster.update_time else None,
            })
```

- [ ] **Step 2: 新增 POST /api/clusters/<id>/mark-known — 传播到全部成员 MAC**
文件: `stranger-air-sensor-api/src/api/routes.py`（在 confirm_cluster 路由之后插入）

```python
# 在 stranger-air-sensor-api/src/api/routes.py 的 confirm_cluster 路由之后新增
    @app.route('/api/clusters/<int:cluster_id>/mark-known', methods=['POST'])
    def mark_cluster_known(cluster_id):
        """标记聚类为已知，并把已知状态传播到全部当前成员 MAC。"""
        session = next(get_session())
        try:
            cluster = session.query(DeviceCluster).get(cluster_id)
            if not cluster:
                return jsonify({'error': 'Cluster not found'}), 404
            cluster.is_known = True
            updated = (
                session.query(Device)
                .filter(Device.cluster_id == cluster_id, Device.is_known == False)  # noqa: E712
                .update({Device.is_known: True}, synchronize_session='fetch')
            )
            session.commit()
            logger.info(f"Cluster {cluster_id} marked known, {updated} members propagated")
            return jsonify({'id': cluster.id, 'is_known': True, 'members_marked': updated})
        except Exception as e:
            session.rollback()
            logger.error(f"Mark cluster known failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
```

- [ ] **Step 3: 创建聚类已知传播集成测试 — 用 SQLite 会话覆盖**

```python
# stranger-air-sensor-api/tests/integration/test_cluster_known.py
# -*- coding: utf-8 -*-
from src.models import Device, DeviceCluster


def _seed(factory, cluster_id=None, mac="aa:bb:cc:dd:ee:ff", is_known=False):
    gen = factory()
    session = next(gen)
    try:
        if cluster_id is None:
            c = DeviceCluster(label="c1", ssid_fingerprint="", confidence=1.0)
            session.add(c); session.flush()
            cluster_id = c.id
        session.add(Device(mac_address=mac, is_random_mac=True, is_known=is_known, cluster_id=cluster_id))
        session.commit()
        return cluster_id
    finally:
        session.close()


def test_mark_cluster_known_propagates_to_members(client, sqlite_session):
    cid = _seed(sqlite_session, mac="11:22:33:44:55:66", is_known=False)
    res = client.post(f"/api/clusters/{cid}/mark-known")
    assert res.status_code == 200
    body = res.get_json()
    assert body["is_known"] is True
    assert body["members_marked"] == 1
    # 验证成员确实被标记
    gen = sqlite_session()
    s = next(gen)
    try:
        dev = s.query(Device).filter(Device.mac_address == "11:22:33:44:55:66").first()
        assert dev.is_known is True
        assert dev.cluster_id == cid
    finally:
        s.close()


def test_mark_unknown_cluster_returns_404(client):
    res = client.post("/api/clusters/9999/mark-known")
    assert res.status_code == 404
```

> 注：`client`/`sqlite_session` 夹具来自 Task 4(v2) 的 conftest；本任务在其基础上
> 扩展。若 conftest 尚未创建，先建（见"陌生人检测 v2"计划 Task 4 Step 4）。

- [ ] **Step 4: 验证聚类已知传播测试**
Run: `cd stranger-air-sensor-api && python -m pytest tests/integration/test_cluster_known.py -q`
Expected:
  - Exit code: 0
  - Output contains: "2 passed"

- [ ] **Step 5: 提交**
Run: `git add stranger-air-sensor-api/src/api/routes.py stranger-air-sensor-api/tests/integration/test_cluster_known.py && git commit -m "feat(api): expose cluster confidence/fingerprint/rotation and add mark-cluster-known with member propagation"`

---

### Task 6: 前端聚类展示置信度 / IE 指纹 / 厂商 / 轮换数 + 标记聚类已知

**Depends on:** Task 5
**Files:**
- Modify: `stranger-air-sensor-web/src/types/index.ts:111-125`（DeviceCluster / Detail）
- Modify: `stranger-air-sensor-web/src/api/client.ts:46-53`（Clusters 区块加 markKnown）
- Modify: 聚类列表/详情页（若存在；否则新增最小展示于 Devices 页）

- [ ] **Step 1: 扩展 DeviceCluster 类型 — 加置信度/指纹/厂商/轮换数/已知**
文件: `stranger-air-sensor-web/src/types/index.ts:111-121`

```typescript
// 替换 stranger-air-sensor-web/src/types/index.ts:111-121 的 DeviceCluster 接口
export interface DeviceCluster {
  id: number;
  label: string;
  ssid_fingerprint: string;
  ie_fingerprint: string | null;
  vendor_guess: string | null;
  confidence: number;
  is_known: boolean;
  rotation_count: number;
  signal_min: number | null;
  signal_max: number | null;
  is_confirmed: boolean;
  member_count: number;
  create_time: string | null;
  update_time: string | null;
}
```

- [ ] **Step 2: 客户端新增 markClusterKnown 方法**
文件: `stranger-air-sensor-web/src/api/client.ts:51-53`（Clusters 区块，mergeCluster 之后）

```typescript
// 在 stranger-air-sensor-web/src/api/client.ts 的 mergeCluster 之后新增
  markClusterKnown: (id: number) =>
    postJSON<{ id: number; is_known: boolean; members_marked: number }>(`/api/clusters/${id}/mark-known`),
```

- [ ] **Step 3: 在聚类列表展示置信度 / 轮换数 / 厂商，并加"标记已知"按钮**

> 实施者注：定位现有聚类列表组件（`Devices.tsx` 或专用聚类视图）。每个聚类行新增：
> `置信度`（Tag：≥0.8 绿/≥0.6 蓝/否则橙）、`轮换{rotation_count}次`、
> `厂商 {vendor_guess ?? '-'}`、`IE {ie_fingerprint ?? '-'}`；行操作加"标记已知"
> 调 `api.markClusterKnown(id)` 后刷新。最小化实现示例：

```tsx
// 在聚类列表的每行 Tag/操作区追加（示例片段，接入到现有列表的 columns/渲染）
<Tag color={c.confidence >= 0.8 ? 'green' : c.confidence >= 0.6 ? 'blue' : 'orange'}>
  置信度 {(c.confidence * 100).toFixed(0)}%
</Tag>
<Tag>轮换 {c.rotation_count} 次</Tag>
{c.vendor_guess && <Tag color="purple">厂商 {c.vendor_guess}</Tag>}
{c.ie_fingerprint && <span style={{ fontFamily: 'var(--cyber-mono)', fontSize: 10 }}>IE {c.ie_fingerprint}</span>}
{!c.is_known && (
  <Button size="small" type="link" onClick={async () => {
    await api.markClusterKnown(c.id);
    // 触发列表刷新（调用方已有 reload）
  }}>标记已知</Button>
)}
```

- [ ] **Step 4: 验证前端类型与构建**
Run: `cd stranger-air-sensor-web && npm run build`
Expected:
  - Exit code: 0
  - Output contains: "built in" 且 does NOT contain: "error TS"

- [ ] **Step 5: 提交**
Run: `git add stranger-air-sensor-web/src/types/index.ts stranger-air-sensor-web/src/api/client.ts && git commit -m "feat(web): show cluster confidence/rotation/vendor/IE and add mark-cluster-known action"`

---

## 执行说明

- Task 1（传感器）与 Task 2（模型/迁移）相互独立，可并行。
- Task 3（ReconciliationService）依赖 Task 2 的字段；其单测为纯函数（相似度/Jaccard），不依赖 Redis。
- Task 4 依赖 1+2+3，是行为切换点（旧 `process_random_mac_device` → 新 `reconcile_random_mac`）。
- Task 5 依赖 2；Task 6 依赖 5 的接口契约（字段名已对齐）。
- 旧 `cluster_service.py` 不删除，仅取消调用，便于回滚。

### 迁移编号协调（重要）

当前 alembic head 为 `009`。本计划与"陌生人检测 v2"计划各新增一条迁移：

| 计划 | 迁移 | 内容 |
|------|------|------|
| 陌生人检测 v2 | `010` | Device 驻留字段 + stranger_alerts 表 |
| 随机 MAC v3（本计划） | `011` | DeviceCluster 虚拟设备字段 |

本计划 Task 2 的迁移写为 `revision='011', down_revision='010'`，表示**在 v2 之后执行**。
若先单独执行本计划（v2 未应用）：把 `down_revision` 改为当前 head `009`，并把本计划迁移
的 `revision` 设为 `010`（相应地 v2 计划的迁移顺延为 `011`）。两条迁移均纯增列、互不冲突，
顺序可互换。

## 验证总表

| 验证 | 命令 | 期望 |
|------|------|------|
| 传感器特征单测 | `cd stranger-air-sensor-api && python -m pytest tests/unit/test_mac_features.py -q` | `5 passed` |
| 迁移 011 | `cd stranger-air-sensor-api && alembic upgrade head` | `Running upgrade 010 -> 011` |
| 聚类相似度单测 | `cd stranger-air-sensor-api && python -m pytest tests/unit/test_reconciliation.py -q` | `4 passed` |
| 聚类已知传播 | `cd stranger-air-sensor-api && python -m pytest tests/integration/test_cluster_known.py -q` | `2 passed` |
| 前端构建 | `cd stranger-air-sensor-web && npm run build` | `built in`，无 `error TS` |

## 与"陌生人检测 v2"计划的衔接

本计划专注随机 MAC 的**识别与兼容**，产出的 `cluster_confidence` / `cluster.is_known`
是 v2 风险评分的高质量输入：高置信多成员聚类（已知轮换手机模式）应在 v2 的
`compute_risk_score` 中进一步降权。两者字段命名已对齐（`cluster_confidence`、`is_known`）。
