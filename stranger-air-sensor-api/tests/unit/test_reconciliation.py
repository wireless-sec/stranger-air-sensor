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
    # IE=0；seq=0.8*0.25=0.2；ssid=1*0.15=0.15；sig≈(1-2/30)*0.1≈0.093 → ~0.44（仍低于 IE 权重 0.5）
    assert 0.3 < score < 0.5


def test_missing_features_yield_zero_similarity():
    a = {"ie_fingerprint": None, "ssid_set": set(), "last_seq": None, "last_signal": None}
    b = {"ie_fingerprint": None, "ssid_set": set(), "last_seq": None, "last_signal": None}
    assert compute_similarity(a, b) == 0.0
