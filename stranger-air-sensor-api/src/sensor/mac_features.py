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
