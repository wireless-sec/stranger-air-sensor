# stranger-air-sensor-api/tests/unit/test_stranger_detection_v3.py
# -*- coding: utf-8 -*-
"""v3 评分增强：驻留窗口分 + 复发节奏分的纯函数单测。"""
from datetime import datetime

from src.services.stranger_detection_service import (
    _dwell_window_score, _recurrence_score, compute_risk_score, score_to_level,
)


NOW = datetime(2026, 7, 20, 15, 0, 0)


def test_dwell_window_score_monotonic():
    assert _dwell_window_score(30) == 15
    assert _dwell_window_score(120) == 15
    assert _dwell_window_score(300) == 8
    assert _dwell_window_score(600) == 8
    assert _dwell_window_score(1800) == 3
    assert _dwell_window_score(3600) == 3
    assert _dwell_window_score(7200) == 0


def test_dwell_window_score_none_returns_zero():
    assert _dwell_window_score(None) == 0


def test_recurrence_score_thresholds():
    assert _recurrence_score(0) == 0
    assert _recurrence_score(1) == 0
    assert _recurrence_score(2) == 6
    assert _recurrence_score(3) == 12
    assert _recurrence_score(10) == 12


def test_compute_risk_score_includes_dwell_and_recurrence():
    # 用较弱信号（-80）使 base 低于 100-27，避免 clamp 掩盖两新分项的真实加和。
    base = compute_risk_score(
        is_random=False, signal_strength=-80, seen_days=1,
        now=NOW, vendor="", dwell_seconds=None, recurrence_count=0,
    )
    with_dwell_rec = compute_risk_score(
        is_random=False, signal_strength=-80, seen_days=1,
        now=NOW, vendor="", dwell_seconds=30, recurrence_count=3,
    )
    assert with_dwell_rec - base == 27


def test_compute_risk_score_clamped_to_100():
    very_high = compute_risk_score(
        is_random=False, signal_strength=-40, seen_days=1,
        now=NOW, vendor="apple", dwell_seconds=30, recurrence_count=10,
    )
    assert very_high <= 100


def test_score_to_level_boundaries_stable():
    assert score_to_level(34) == "low"
    assert score_to_level(35) == "medium"
    assert score_to_level(64) == "medium"
    assert score_to_level(65) == "high"
