# stranger-air-sensor-api/tests/unit/test_stranger_detection.py
# -*- coding: utf-8 -*-
from datetime import datetime, timedelta

from src.services.stranger_detection_service import (
    compute_risk_score, score_to_level, should_auto_whitelist,
    should_re_alert, update_seen_stats,
)


class _FakeDevice:
    """轻量替身，避免单测依赖数据库。字段对齐 Device 模型。"""
    def __init__(self, seen_count=0, seen_days=0, last_seen_date=None,
                 last_alerted_at=None, is_known=False, cluster_id=None):
        self.seen_count = seen_count
        self.seen_days = seen_days
        self.last_seen_date = last_seen_date
        self.last_alerted_at = last_alerted_at
        self.is_known = is_known
        self.cluster_id = cluster_id


# --- compute_risk_score / score_to_level ---
def test_real_mac_strong_signal_night_scores_high():
    score = compute_risk_score(
        is_random=False, signal_strength=-50, seen_days=0,
        now=datetime(2026, 6, 15, 3, 0), vendor="Apple, Inc.",
    )
    assert score >= 65
    assert score_to_level(score) == "high"


def test_random_mac_weak_signal_daytime_scores_low():
    score = compute_risk_score(
        is_random=True, signal_strength=-85, seen_days=5,
        now=datetime(2026, 6, 15, 14, 0), is_clustered=True, vendor="",
    )
    assert score < 35
    assert score_to_level(score) == "low"


def test_score_clamped_to_0_and_100():
    # 各因素全开（真实MAC + 最强信号 + 深夜 + 首日 + 手机厂商）= 35+25+15+18+6 = 99，不超过上限
    very_high = compute_risk_score(False, -30, 0, datetime(2026, 6, 15, 3, 0), vendor="Apple")
    assert very_high <= 100
    assert very_high >= 95
    # 全部弱因素 + 聚类扣分，确保不为负
    low = compute_risk_score(True, None, 5, datetime(2026, 6, 15, 14, 0), is_clustered=True)
    assert low >= 0


def test_clustered_random_lowers_score():
    base = compute_risk_score(True, -60, 0, datetime(2026, 6, 15, 14, 0))
    clustered = compute_risk_score(True, -60, 0, datetime(2026, 6, 15, 14, 0), is_clustered=True)
    assert clustered == base - 8


def test_phone_vendor_adds_points():
    with_vendor = compute_risk_score(False, -60, 0, datetime(2026, 6, 15, 14, 0), vendor="Samsung")
    without = compute_risk_score(False, -60, 0, datetime(2026, 6, 15, 14, 0), vendor="")
    assert with_vendor == without + 6


# --- should_auto_whitelist ---
def test_auto_whitelist_requires_both_days_and_seen():
    assert should_auto_whitelist(_FakeDevice(seen_days=2, seen_count=20)) is True
    assert should_auto_whitelist(_FakeDevice(seen_days=2, seen_count=5)) is False
    assert should_auto_whitelist(_FakeDevice(seen_days=1, seen_count=100)) is False


# --- should_re_alert ---
def test_re_alert_when_never_alerted():
    assert should_re_alert(_FakeDevice(last_alerted_at=None), datetime(2026, 6, 15)) is True


def test_no_re_alert_within_cooldown():
    now = datetime(2026, 6, 15, 12, 0)
    recent = now - timedelta(hours=1)
    assert should_re_alert(_FakeDevice(last_alerted_at=recent), now) is False


def test_re_alert_after_cooldown():
    now = datetime(2026, 6, 15, 12, 0)
    old = now - timedelta(hours=7)
    assert should_re_alert(_FakeDevice(last_alerted_at=old), now) is True


# --- update_seen_stats ---
def test_update_seen_stats_increments_count_and_rolls_over_day():
    dev = _FakeDevice(seen_count=3, seen_days=1, last_seen_date=datetime(2026, 6, 14).date())
    update_seen_stats(dev, datetime(2026, 6, 15, 10, 0))
    assert dev.seen_count == 4
    assert dev.seen_days == 2
    assert dev.last_seen_date == datetime(2026, 6, 15).date()


def test_update_seen_stats_same_day_only_increments_count():
    dev = _FakeDevice(seen_count=3, seen_days=1, last_seen_date=datetime(2026, 6, 15).date())
    update_seen_stats(dev, datetime(2026, 6, 15, 22, 0))
    assert dev.seen_count == 4
    assert dev.seen_days == 1  # 未跨日，不增加
