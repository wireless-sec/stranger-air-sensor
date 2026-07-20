# stranger-air-sensor-api/src/services/stranger_detection_service.py
# -*- coding: utf-8 -*-
"""
StrangerDetectionService — 陌生人检测核心判定。

设计要点（针对旧算法的缺陷）：
1. 不再“首次出现即告警、之后永久沉默”。对所有非已知设备的每次观测都过一遍判定。
2. 驻留自动白名单：一个非已知设备若跨多天、被多次观测到，则视为常驻设备，自动转 is_known。
3. 消失后再告警：非已知设备上次告警距今超过冷却时间，再次出现时重新告警（捕获反复来访的访客）。
4. 复合风险评分：综合 MAC 类型 / 新颖度 / 接近度 / 时段 / 厂商 / 是否已聚类，输出 0-100 分与等级。
5. 告警 upsert：同一设备的未处理告警刷新而非新增，实现后端去重与持久化。
"""
import logging
import os
from datetime import datetime
from typing import Optional

from sqlalchemy.orm import Session

from src.models import Device, StrangerAlert

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# 可调阈值（环境变量覆盖）
# ---------------------------------------------------------------------------
AUTO_WHITELIST_MIN_DAYS = int(os.getenv("SAS_AUTO_WHITELIST_MIN_DAYS", "2"))
AUTO_WHITELIST_MIN_SEEN = int(os.getenv("SAS_AUTO_WHITELIST_MIN_SEEN", "20"))
REDETECT_COOLDOWN_SEC = int(os.getenv("SAS_REDETECT_COOLDOWN_SEC", "21600"))  # 6 小时

# 手机类厂商关键字（用于风险加分 —— 移动设备更可能是人）
PHONE_VENDOR_KEYWORDS = ("apple", "samsung", "google", "xiaomi", "huawei",
                         "motorola", "oneplus", "oppo", "vivo", "hmd", "nokia")


def update_seen_stats(device: Device, now: datetime) -> None:
    """更新设备的观测次数与跨自然日数。每次收到该设备的 probe 都应调用。"""
    device.seen_count = (device.seen_count or 0) + 1
    today = now.date()
    if device.last_seen_date != today:
        device.seen_days = (device.seen_days or 0) + 1
        device.last_seen_date = today


def should_auto_whitelist(device: Device) -> bool:
    """驻留启发式：跨多天且多次被观测 → 视为常驻设备，应自动转为已知。"""
    return (device.seen_days or 0) >= AUTO_WHITELIST_MIN_DAYS and \
           (device.seen_count or 0) >= AUTO_WHITELIST_MIN_SEEN


def should_re_alert(device: Device, now: datetime) -> bool:
    """非已知设备是否应再次告警：从未告警过，或上次告警已超过冷却时间。"""
    if device.last_alerted_at is None:
        return True
    elapsed = (now - device.last_alerted_at).total_seconds()
    return elapsed > REDETECT_COOLDOWN_SEC


def _proximity_score(signal_strength: Optional[int]) -> int:
    """信号越强（距离越近）风险越高。"""
    if signal_strength is None:
        return 5
    if signal_strength >= -55:
        return 25
    if signal_strength >= -65:
        return 18
    if signal_strength >= -75:
        return 10
    return 4


def _novelty_score(seen_days: int) -> int:
    """越新出现的设备越像陌生人。"""
    if seen_days <= 1:
        return 18
    if seen_days == 2:
        return 9
    return 0


def _time_of_day_score(now: datetime) -> int:
    """深夜时段（22:00-06:00）出现更可疑。"""
    hour = now.hour
    if hour >= 22 or hour < 6:
        return 15
    return 0


def _vendor_score(vendor: str) -> int:
    """手机类厂商加分（移动设备更可能是人）。"""
    if not vendor:
        return 0
    v = vendor.lower()
    return 6 if any(k in v for k in PHONE_VENDOR_KEYWORDS) else 0


def _dwell_window_score(dwell_seconds: Optional[float]) -> int:
    """
    驻留时长窗口分：刚出现（短驻留）更像陌生人在路过。
    第一档：≤2 分钟（典型访客路过）→ +15
    第二档：≤10 分钟 → +8
    第三档：≤1 小时 → +3
    长驻留（>1 小时常驻设备）→ 0（更可能是常驻，交给驻留白名单处理）
    """
    if dwell_seconds is None:
        return 0
    if dwell_seconds <= 120:
        return 15
    if dwell_seconds <= 600:
        return 8
    if dwell_seconds <= 3600:
        return 3
    return 0


def _recurrence_score(recurrence_count: int) -> int:
    """
    复发节奏分：非已知设备多次来访（跨多个告警冷却周期仍反复出现）更可疑。
    recurrence_count = 历史累计触发告警的次数。
    """
    if recurrence_count >= 3:
        return 12
    if recurrence_count == 2:
        return 6
    return 0


def compute_risk_score(is_random: bool,
                       signal_strength: Optional[int],
                       seen_days: int,
                       now: datetime,
                       is_clustered: bool = False,
                       vendor: str = "",
                       dwell_seconds: Optional[float] = None,
                       recurrence_count: int = 0) -> int:
    """计算 0-100 的复合风险分。v3 新增驻留窗口 + 复发节奏。"""
    score = 0
    score += 12 if is_random else 35          # MAC 类型
    score += _novelty_score(seen_days)         # 新颖度
    score += _proximity_score(signal_strength) # 接近度
    score += _time_of_day_score(now)           # 时段
    score += _vendor_score(vendor)             # 厂商
    if is_clustered:
        score -= 8                             # 已聚类的随机 MAC 新颖度更低
    score += _dwell_window_score(dwell_seconds)   # v3: 短驻留加分
    score += _recurrence_score(recurrence_count)   # v3: 反复来访加分
    return max(0, min(100, score))


def score_to_level(score: int) -> str:
    """分数映射到告警等级。"""
    if score >= 65:
        return "high"
    if score >= 35:
        return "medium"
    return "low"


def level_message(level: str, mac_address: str, score: int,
                  is_random: bool, cluster_label: Optional[str] = None) -> str:
    """生成面向用户的告警文案。"""
    if is_random and cluster_label:
        return f"🎲 随机MAC（已关联 {cluster_label}）风险{score} — {mac_address}"
    if is_random:
        return f"🎲 新随机MAC设备 风险{score} — {mac_address}"
    if level == "high":
        return f"🚨 真实MAC陌生人 风险{score} — {mac_address}"
    return f"🔍 未知设备 风险{score} — {mac_address}"


def record_stranger_alert(session: Session, device_type: str, mac_address: str,
                          level: str, score: int, message: str,
                          ssid: Optional[str] = None,
                          signal_strength: Optional[int] = None,
                          cluster_id: Optional[int] = None) -> StrangerAlert:
    """upsert 一条未处理的告警：存在则刷新，否则新建。返回该告警记录。"""
    existing = session.query(StrangerAlert).filter(
        StrangerAlert.device_mac == mac_address,
        StrangerAlert.is_resolved == False,  # noqa: E712
    ).order_by(StrangerAlert.create_time.desc()).first()
    if existing:
        existing.alert_level = level
        existing.risk_score = score
        existing.message = message
        existing.ssid = ssid
        existing.signal_strength = signal_strength
        existing.cluster_id = cluster_id
        return existing
    alert = StrangerAlert(
        device_type=device_type,
        device_mac=mac_address,
        alert_level=level,
        risk_score=score,
        message=message,
        ssid=ssid,
        signal_strength=signal_strength,
        cluster_id=cluster_id,
    )
    session.add(alert)
    session.flush()
    return alert


def detect_stranger(session: Session, device: Device, mac_address: str,
                    ssid: Optional[str], signal_strength: Optional[int],
                    is_random: bool, is_new_device: bool,
                    is_clustered: bool = False, cluster_label: Optional[str] = None,
                    vendor: str = "", now: Optional[datetime] = None,
                    device_type: str = "wifi") -> Optional[dict]:
    """
    对一次设备观测做统一陌生人判定。返回告警 payload（需 publish）或 None（不发告警）。

    v3 改进：
    - 计算该 MAC 自 first_seen 以来的驻留时长 dwell_seconds，传入评分（短驻留加分）
    - 复发节奏：基于该设备历史已触发告警的次数（由 StrangerAlert 表统计）加分
    """
    if now is None:
        now = datetime.now()

    update_seen_stats(device, now)

    # 2. 驻留自动白名单
    if not device.is_known and should_auto_whitelist(device):
        device.is_known = True
        device.is_auto_whitelisted = True
        logger.info(f"Auto-whitelisted resident device {mac_address} "
                    f"(seen_days={device.seen_days}, seen_count={device.seen_count})")
        return None

    # 3. 已知设备（含刚自动白名单的）不发告警
    if device.is_known:
        return None

    # v3: 驻留时长（秒）—— 从首次出现到当前
    dwell_seconds: Optional[float] = None
    if device.create_time is not None:
        dwell_seconds = (now - device.create_time).total_seconds()

    # v3: 复发次数 —— 该设备历史累计未处理/已处理告警数
    recurrence_count = session.query(StrangerAlert).filter(
        StrangerAlert.device_mac == mac_address
    ).count()

    # 4. 风险评分 + 持久化
    score = compute_risk_score(
        is_random, signal_strength, device.seen_days or 0,
        now, is_clustered=is_clustered, vendor=vendor,
        dwell_seconds=dwell_seconds, recurrence_count=recurrence_count,
    )
    level = score_to_level(score)
    message = level_message(level, mac_address, score, is_random, cluster_label)
    record_stranger_alert(
        session, device_type, mac_address, level, score, message,
        ssid=ssid, signal_strength=signal_strength, cluster_id=device.cluster_id,
    )

    # 5. 是否触发推送
    if not (is_new_device or should_re_alert(device, now)):
        return None

    device.last_alerted_at = now
    return {
        "device_type": device_type,
        "mac_address": mac_address,
        "ssid": ssid,
        "signal_strength": signal_strength,
        "is_random_mac": is_random,
        "alert_level": level,
        "risk_score": score,
        "message": message,
        "timestamp": now.isoformat(),
    }
