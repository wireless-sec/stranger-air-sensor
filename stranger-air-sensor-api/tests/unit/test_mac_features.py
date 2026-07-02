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
