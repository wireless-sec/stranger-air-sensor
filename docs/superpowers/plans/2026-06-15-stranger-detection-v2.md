# Stranger Detection v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 把“陌生人 = 首次出现的未知 MAC”升级为“基于复发 / 驻留时长 / 接近度 / 时段 / 厂商的复合风险评分”，加入自动白名单（驻留设备自动转已知）、消失后再次出现的二次告警、持久化告警记录，并修复 BLE 告警频道不匹配的 bug。

**Architecture:** Probe 上传 → 更新设备的 `seen_count`/`seen_days`（驻留统计）→ `StrangerDetectionService.detect_stranger()` 统一判定（驻留自动白名单 → 已知则跳过 → 否则算复合风险分 + 是否需要再次告警）→ `record_stranger_alert()` 在 `stranger_alerts` 表里 upsert（带冷却的去重持久告警）→ 命中告警时 publish 到 Redis `stranger_alert` 频道。新增 `/api/alerts` 路由做列表 / 标记已处理。BLE 新设备走同一套评分与持久化，并修正频道名。前端新增「告警」页面消费持久告警。

**Tech Stack:** Python 3.12, Flask 3.0.3, SQLAlchemy 2.0.30, Alembic 1.13.1, PostgreSQL 15（生产）/ SQLite（测试）, Redis 5.0.7, pytest 8.2.2（新增）, React 19 + Ant Design 6 + TypeScript 5

**Risks:**
- Task 1 给共享的 `Device` 模型加字段 → 缓解：迁移全部带 `server_default`，纯增量，不影响现有路由读取
- Task 3 改写 `upload_probes` 的核心判定块 → 缓解：判定逻辑全部抽到可单测的 service，路由只做编排；先跑 service 单测再改路由
- 项目无测试基建 → 缓解：Task 2 顺带引入 pytest + SQLite 会话覆盖，纯函数单测不依赖外部服务
- BLE 频道改名属行为变更 → 缓解：与现有 `stranger_alert` 频道对齐，Dashboard 已订阅该频道，改完即生效

---

### Task 1: 持久化告警表 + Device 驻留统计字段

**Depends on:** None
**Files:**
- Create: `stranger-air-sensor-api/alembic/versions/010_add_stranger_detection.py`
- Create: `stranger-air-sensor-api/src/models/stranger_alert.py`
- Modify: `stranger-air-sensor-api/src/models/device.py:12-24`
- Modify: `stranger-air-sensor-api/src/models/__init__.py:4-19`

- [ ] **Step 1: 创建迁移 010 — 给 devices 加 5 个驻留统计字段，并新建 stranger_alerts 表**

```python
# stranger-air-sensor-api/alembic/versions/010_add_stranger_detection.py
"""add stranger detection fields and stranger_alerts table

Revision ID: 010
Revises: 009
Create Date: 2026-06-15
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = '010'
down_revision: Union[str, None] = '009'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # --- devices: recurrence / dwell-time / cooldown tracking ---
    op.add_column('devices', sa.Column('seen_count', sa.Integer(), nullable=False, server_default='0'))
    op.add_column('devices', sa.Column('seen_days', sa.Integer(), nullable=False, server_default='0'))
    op.add_column('devices', sa.Column('last_seen_date', sa.Date(), nullable=True))
    op.add_column('devices', sa.Column('last_alerted_at', sa.DateTime(), nullable=True))
    op.add_column('devices', sa.Column('is_auto_whitelisted', sa.Boolean(), nullable=False, server_default=sa.text('false')))

    # --- stranger_alerts: persistent, deduped alert log ---
    op.create_table(
        'stranger_alerts',
        sa.Column('id', sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column('device_type', sa.String(16), nullable=False),
        sa.Column('device_mac', sa.String(64), nullable=True),
        sa.Column('alert_level', sa.String(16), nullable=False),
        sa.Column('risk_score', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('message', sa.Text(), nullable=True),
        sa.Column('ssid', sa.String(128), nullable=True),
        sa.Column('signal_strength', sa.Integer(), nullable=True),
        sa.Column('cluster_id', sa.Integer(), nullable=True),
        sa.Column('is_resolved', sa.Boolean(), nullable=False, server_default=sa.text('false')),
        sa.Column('resolved_at', sa.DateTime(), nullable=True),
        sa.Column('create_time', sa.DateTime(), nullable=True),
        sa.Column('update_time', sa.DateTime(), nullable=True),
    )
    op.create_index('ix_stranger_alerts_mac', 'stranger_alerts', ['device_mac'])
    op.create_index('ix_stranger_alerts_unresolved', 'stranger_alerts', ['is_resolved'])


def downgrade() -> None:
    op.drop_index('ix_stranger_alerts_unresolved', table_name='stranger_alerts')
    op.drop_index('ix_stranger_alerts_mac', table_name='stranger_alerts')
    op.drop_table('stranger_alerts')
    op.drop_column('devices', 'is_auto_whitelisted')
    op.drop_column('devices', 'last_alerted_at')
    op.drop_column('devices', 'last_seen_date')
    op.drop_column('devices', 'seen_days')
    op.drop_column('devices', 'seen_count')
```

- [ ] **Step 2: 扩展 Device 模型 — 增加 seen_count / seen_days / last_seen_date / last_alerted_at / is_auto_whitelisted**
文件: `stranger-air-sensor-api/src/models/device.py:12-24`

```python
# 替换 stranger-air-sensor-api/src/models/device.py:12-24 的整个 Device 类
from datetime import date, datetime
from typing import Optional

from sqlalchemy import Integer, String, Boolean, Date, DateTime, ForeignKey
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
    last_signal_strength: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # 驻留统计：被观测的总次数 / 跨越的不同自然日数
    seen_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    seen_days: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_seen_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    # 最近一次产生告警的时间（用于冷却 / 消失后再次告警）
    last_alerted_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    # 是否由驻留启发式自动转为已知（区别于手动 mark-known）
    is_auto_whitelisted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
```

- [ ] **Step 3: 创建 StrangerAlert 模型 — 持久化、可去重、可标记已处理的告警记录**

```python
# stranger-air-sensor-api/src/models/stranger_alert.py
# -*- coding: utf-8 -*-
"""StrangerAlert — 持久化的陌生人告警记录，支持冷却去重与已处理标记。"""
from datetime import datetime
from typing import Optional

from sqlalchemy import Integer, String, Text, Boolean, DateTime
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class StrangerAlert(Base, TimestampMixin):
    """一次陌生人告警事件。同一设备的未处理告警会被 upsert（刷新而非新增）。"""
    __tablename__ = "stranger_alerts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    # 'wifi' | 'ble' | 'cellular'
    device_type: Mapped[str] = mapped_column(String(16), nullable=False)
    device_mac: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    # 'low' | 'medium' | 'high'
    alert_level: Mapped[str] = mapped_column(String(16), nullable=False)
    risk_score: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    ssid: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    signal_strength: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    cluster_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    is_resolved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
```

- [ ] **Step 4: 注册 StrangerAlert 到 models 包 — 让 Base.metadata 与 alembic 感知新表**
文件: `stranger-air-sensor-api/src/models/__init__.py:4-19`

```python
# 替换 stranger-air-sensor-api/src/models/__init__.py 的全部内容
# stranger-air-sensor-api/src/models/__init__.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from src.models.base import Base, TimestampMixin
from src.models.beacon_package import BeaconPackage
from src.models.ble_device import BLEDevice
from src.models.cell_tower import CellTower
from src.models.device import Device
from src.models.device_cluster import DeviceCluster
from src.models.device_wifi import DeviceWifi
from src.models.sensor import Sensor
from src.models.signal_reading import SignalReading
from src.models.stranger_alert import StrangerAlert
from src.models.wifi import Wifi

__all__ = [
    "Base", "TimestampMixin", "BeaconPackage", "BLEDevice",
    "CellTower", "Device", "DeviceCluster", "DeviceWifi",
    "Sensor", "SignalReading", "StrangerAlert", "Wifi",
]
```

- [ ] **Step 5: 应用迁移并验证表结构**
Run: `cd stranger-air-sensor-api && alembic upgrade head`
Expected:
  - Exit code: 0
  - Output contains: "Running upgrade 009 -> 010"

Run: `cd stranger-air-sensor-api && python -c "from src.models import StrangerAlert, Device; print(StrangerAlert.__tablename__, Device.seen_count.name)"`
Expected:
  - Exit code: 0
  - Output contains: "stranger_alerts seen_count"

- [ ] **Step 6: 提交**
Run: `git add stranger-air-sensor-api/alembic/versions/010_add_stranger_detection.py stranger-air-sensor-api/src/models/stranger_alert.py stranger-air-sensor-api/src/models/device.py stranger-air-sensor-api/src/models/__init__.py && git commit -m "feat(api): add Device dwell-time fields and persistent StrangerAlert model"`

---

### Task 2: 陌生人检测核心服务 + 单元测试

**Depends on:** Task 1
**Files:**
- Create: `stranger-air-sensor-api/src/services/stranger_detection_service.py`
- Create: `stranger-air-sensor-api/tests/unit/__init__.py`
- Create: `stranger-air-sensor-api/tests/unit/test_stranger_detection.py`
- Modify: `stranger-air-sensor-api/requirements.txt` (add pytest)

- [ ] **Step 1: 在 requirements 中添加 pytest — 为后续单测与集成测试提供运行器**
文件: `stranger-air-sensor-api/requirements.txt`（在末尾追加一行）

```text
pytest==8.2.2
```

Run: `cd stranger-air-sensor-api && pip install pytest==8.2.2`
Expected:
  - Exit code: 0
  - Output does NOT contain: "error"

- [ ] **Step 2: 创建 StrangerDetectionService — 风险评分 / 驻留自动白名单 / 消失后再告警 / 告警 upsert**

```python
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


def compute_risk_score(is_random: bool,
                       signal_strength: Optional[int],
                       seen_days: int,
                       now: datetime,
                       is_clustered: bool = False,
                       vendor: str = "") -> int:
    """计算 0-100 的复合风险分。"""
    score = 0
    score += 12 if is_random else 35          # MAC 类型：真实 MAC 更具识别性 / 更可疑
    score += _novelty_score(seen_days)         # 新颖度
    score += _proximity_score(signal_strength) # 接近度
    score += _time_of_day_score(now)           # 时段
    score += _vendor_score(vendor)             # 厂商
    if is_clustered:
        score -= 8                             # 已聚类的随机 MAC 新颖度更低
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

    流程：
    1. 更新驻留统计
    2. 满足驻留启发式 → 自动白名单，不发告警
    3. 已知设备 → 不发告警
    4. 算风险分与等级；upsert 持久告警
    5. 仅当“首次出现”或“冷却期已过”才返回 payload 触发推送，并更新 last_alerted_at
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

    # 4. 风险评分 + 持久化
    score = compute_risk_score(is_random, signal_strength, device.seen_days or 0,
                               now, is_clustered=is_clustered, vendor=vendor)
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
```

- [ ] **Step 3: 创建 tests 包初始化文件**

```python
# stranger-air-sensor-api/tests/__init__.py
# （空文件，使 tests 成为可导入包）
```

```python
# stranger-air-sensor-api/tests/unit/__init__.py
# （空文件）
```

- [ ] **Step 4: 创建纯函数单元测试 — 覆盖评分 / 等级 / 驻留 / 再告警判定（不依赖数据库）**

```python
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
    very_high = compute_risk_score(False, -30, 0, datetime(2026, 6, 15, 3, 0), vendor="Apple")
    assert very_high == 100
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
```

- [ ] **Step 5: 验证检测服务单元测试**
Run: `cd stranger-air-sensor-api && python -m pytest tests/unit/test_stranger_detection.py -q`
Expected:
  - Exit code: 0
  - Output contains: "11 passed"

- [ ] **Step 6: 提交**
Run: `git add stranger-air-sensor-api/src/services/stranger_detection_service.py stranger-air-sensor-api/tests stranger-air-sensor-api/requirements.txt && git commit -m "feat(api): add StrangerDetectionService with risk scoring, auto-whitelist, re-alert and unit tests"`

---

### Task 3: 用统一检测服务改写 WiFi Probe 上传路径

**Depends on:** Task 1, Task 2
**Files:**
- Modify: `stranger-air-sensor-api/src/api/sensor_routes.py:16` (imports)
- Modify: `stranger-air-sensor-api/src/api/sensor_routes.py:104-245` (per-probe loop + detection block)

- [ ] **Step 1: 在 sensor_routes 顶部导入检测服务与 OUI 查询**
文件: `stranger-air-sensor-api/src/api/sensor_routes.py:16`

```python
# 替换 stranger-air-sensor-api/src/api/sensor_routes.py:16（在现有 process_random_mac_device 导入下方新增两行）
from src.services.cluster_service import process_random_mac_device
from src.services.stranger_detection_service import detect_stranger
from src.services.oui_lookup import lookup_vendor
```

- [ ] **Step 2: 改写 upload_probes 的 per-probe 主循环 — 走统一判定，对所有非已知设备每次观测都评估**
文件: `stranger-air-sensor-api/src/api/sensor_routes.py:104-245`（替换从 `for p in data['probes']:` 到 `processed += 1` 的循环体）

```python
# 替换 stranger-air-sensor-api/src/api/sensor_routes.py:104-236 的循环体
            for p in data['probes']:
                mac_address = p.get('mac_address')
                if not mac_address:
                    continue

                is_random = _is_random_mac(mac_address)
                is_new_device = False

                device = session.query(Device).filter(
                    Device.mac_address == mac_address
                ).first()
                if device:
                    device.update_time = datetime.now()
                    if is_random != device.is_random_mac:
                        device.is_random_mac = is_random
                    signal = p.get('signal_strength')
                    if signal is not None:
                        device.last_signal_strength = signal
                else:
                    is_new_device = True
                    device = Device(
                        mac_address=mac_address,
                        is_random_mac=is_random,
                        is_known=False,
                        last_signal_strength=p.get('signal_strength'),
                    )
                    session.add(device)
                    session.flush()

                # Record per-sensor signal reading for triangulation
                sig = p.get('signal_strength')
                if sig is not None:
                    distance = round(10 ** ((abs(sig) - 30) / 20), 1)
                    reading = session.query(SignalReading).filter(
                        SignalReading.sensor_id == sensor_id,
                        SignalReading.device_mac == mac_address,
                    ).first()
                    if reading:
                        reading.signal_strength = sig
                        reading.distance = distance
                        reading.update_time = datetime.now()
                    else:
                        session.add(SignalReading(
                            sensor_id=sensor_id,
                            device_mac=mac_address,
                            signal_strength=sig,
                            distance=distance,
                        ))

                ssid = p.get('ssid')
                if ssid:
                    wifi = session.query(Wifi).filter(Wifi.ssid == ssid).first()
                    if not wifi:
                        wifi = Wifi(ssid=ssid)
                        session.add(wifi)
                        session.flush()

                    existing = session.query(DeviceWifi).filter(
                        DeviceWifi.device_id == device.id,
                        DeviceWifi.wifi_id == wifi.id,
                    ).first()
                    if not existing:
                        session.add(DeviceWifi(device_id=device.id, wifi_id=wifi.id))

                # --- 随机 MAC 聚类（保留原有逻辑，为评分提供 is_clustered / cluster_label）---
                cluster_id = None
                cluster_label = None
                if device.is_random_mac:
                    cluster_id = process_random_mac_device(
                        mac_address, ssid, sig, device
                    )
                    if cluster_id:
                        session.flush()
                        cluster = session.query(DeviceCluster).get(cluster_id)
                        if cluster:
                            cluster_label = cluster.label

                # --- 统一陌生人检测（驻留白名单 / 风险评分 / 消失后再告警 / 持久化）---
                vendor = lookup_vendor(mac_address[:8].upper()) if mac_address else ""
                alert_payload = detect_stranger(
                    session, device, mac_address, ssid, sig,
                    is_random=device.is_random_mac, is_new_device=is_new_device,
                    is_clustered=bool(cluster_id), cluster_label=cluster_label,
                    vendor=vendor, device_type="wifi",
                )
                if alert_payload:
                    alert_payload['channel'] = p.get('channel')
                    alert_payload['cluster_id'] = cluster_id
                    alert_payload['cluster_label'] = cluster_label
                    stranger_alerts.append(alert_payload)

                try:
                    redis_client.publish('devices', json.dumps({
                        'mac_address': mac_address,
                        'ssid': ssid,
                        'signal_strength': sig,
                        'channel': p.get('channel'),
                    }))
                except Exception as e:
                    logger.warning(f"Redis publish failed: {e}")

                processed += 1
```

- [ ] **Step 3: 验证路由可导入、表结构一致**
Run: `cd stranger-air-sensor-api && python -c "from src.api.sensor_routes import register_sensor_routes; print('ok')"`
Expected:
  - Exit code: 0
  - Output contains: "ok"

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-api/src/api/sensor_routes.py && git commit -m "feat(api): route WiFi probe detection through unified StrangerDetectionService"`

---

### Task 4: 告警查询 / 处理 API + 集成测试

**Depends on:** Task 1, Task 2
**Files:**
- Create: `stranger-air-sensor-api/src/api/alert_routes.py`
- Modify: `stranger-air-sensor-api/src/api/app.py:11-22` (register)
- Modify: `stranger-air-sensor-api/src/api/routes.py:429-452` (stats unresolved count)
- Create: `stranger-air-sensor-api/tests/conftest.py`
- Create: `stranger-air-sensor-api/tests/integration/__init__.py`
- Create: `stranger-air-sensor-api/tests/integration/test_alert_routes.py`

- [ ] **Step 1: 创建告警路由 — 列表（含过滤）/ 单条标记已处理 / 全部标记已处理**

```python
# stranger-air-sensor-api/src/api/alert_routes.py
# -*- coding: utf-8 -*-
"""Stranger alert query & resolution routes."""
import logging
from datetime import datetime

from flask import jsonify, request
from sqlalchemy import desc

from src.db.device_database import get_session
from src.models import StrangerAlert

logger = logging.getLogger(__name__)


def register_alert_routes(app):
    @app.route('/api/alerts', methods=['GET'])
    def list_alerts():
        """列出告警，支持 level / resolved / device_type / limit 过滤，最新优先。"""
        level = request.args.get('level')
        device_type = request.args.get('device_type')
        resolved = request.args.get('resolved')
        limit = request.args.get('limit', 100, type=int)

        session = next(get_session())
        try:
            q = session.query(StrangerAlert)
            if level:
                q = q.filter(StrangerAlert.alert_level == level)
            if device_type:
                q = q.filter(StrangerAlert.device_type == device_type)
            if resolved is not None and resolved != '':
                q = q.filter(StrangerAlert.is_resolved == (resolved.lower() == 'true'))
            alerts = q.order_by(desc(StrangerAlert.update_time)).limit(limit).all()
            return jsonify([{
                'id': a.id,
                'device_type': a.device_type,
                'device_mac': a.device_mac,
                'alert_level': a.alert_level,
                'risk_score': a.risk_score,
                'message': a.message,
                'ssid': a.ssid,
                'signal_strength': a.signal_strength,
                'cluster_id': a.cluster_id,
                'is_resolved': a.is_resolved,
                'resolved_at': a.resolved_at.isoformat() if a.resolved_at else None,
                'create_time': a.create_time.isoformat() if a.create_time else None,
                'update_time': a.update_time.isoformat() if a.update_time else None,
            } for a in alerts])
        finally:
            session.close()

    @app.route('/api/alerts/<int:alert_id>/resolve', methods=['POST'])
    def resolve_alert(alert_id):
        """标记单条告警为已处理。"""
        session = next(get_session())
        try:
            a = session.query(StrangerAlert).get(alert_id)
            if not a:
                return jsonify({'error': 'Alert not found'}), 404
            a.is_resolved = True
            a.resolved_at = datetime.now()
            session.commit()
            return jsonify({'id': a.id, 'is_resolved': True})
        except Exception as e:
            session.rollback()
            logger.error(f"Resolve alert failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/alerts/resolve-all', methods=['POST'])
    def resolve_all_alerts():
        """将所有未处理告警批量标记为已处理。"""
        session = next(get_session())
        try:
            updated = (
                session.query(StrangerAlert)
                .filter(StrangerAlert.is_resolved == False)  # noqa: E712
                .update({StrangerAlert.is_resolved: True,
                         StrangerAlert.resolved_at: datetime.now()},
                        synchronize_session='fetch')
            )
            session.commit()
            return jsonify({'updated': updated})
        except Exception as e:
            session.rollback()
            logger.error(f"Resolve all alerts failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
```

- [ ] **Step 2: 注册告警路由到 app**
文件: `stranger-air-sensor-api/src/api/app.py:11-22`

```python
# 替换 stranger-air-sensor-api/src/api/app.py:7-23 的 import 与注册区块
from src.api.alert_routes import register_alert_routes
from src.api.ble_routes import register_ble_routes
from src.api.cellular_routes import register_cellular_routes
from src.api.routes import register_routes
from src.api.sensor_mgmt_routes import register_sensor_mgmt_routes
from src.api.sensor_routes import register_sensor_routes
from src.api.ws import register_socketio

app = Flask(__name__)
CORS(app, resources={r"/api/*": {"origins": "*"}})
socketio = SocketIO(app, cors_allowed_origins="*", async_mode="threading")

register_routes(app)
register_sensor_routes(app)
register_ble_routes(app)
register_cellular_routes(app)
register_sensor_mgmt_routes(app)
register_alert_routes(app)
register_socketio(socketio)
```

- [ ] **Step 3: 在 /api/stats 增加 unresolved_alert_count**
文件: `stranger-air-sensor-api/src/api/routes.py:429-452`（在 stats() 返回的 dict 内追加一行，并补 import）

```python
# 替换 stranger-air-sensor-api/src/api/routes.py:12 的 import 行，追加 StrangerAlert
from src.models import Device, Wifi, BeaconPackage, DeviceWifi, BLEDevice, DeviceCluster, CellTower, Sensor, SignalReading, StrangerAlert
```

```python
# 文件: stranger-air-sensor-api/src/api/routes.py:449（在 'today_new_count' 这一行之后、闭合括号前插入）
                'unresolved_alert_count': session.query(func.count(StrangerAlert.id)).filter(
                    StrangerAlert.is_resolved == False  # noqa: E712
                ).scalar(),
```

- [ ] **Step 4: 创建 conftest.py — 提供基于 SQLite 的会话覆盖与 Flask 测试客户端**

```python
# stranger-air-sensor-api/tests/conftest.py
# -*- coding: utf-8 -*-
"""测试公共夹具：内存 SQLite 会话 + Flask 测试客户端。"""
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from src.models import Base


@pytest.fixture
def sqlite_session():
    """返回绑定到全新内存 SQLite（建好全部表）的 Session 工厂与一个 session。"""
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)

    def factory():
        session = SessionLocal()
        try:
            yield session
        finally:
            session.close()

    return factory


@pytest.fixture
def client(sqlite_session, monkeypatch):
    """Flask 测试客户端，把 alert_routes 的 get_session 指向内存 SQLite。"""
    from src.api import alert_routes
    monkeypatch.setattr(alert_routes, "get_session", sqlite_session)
    from src.api.app import app
    app.config.update(TESTING=True)
    return app.test_client()
```

```python
# stranger-air-sensor-api/tests/integration/__init__.py
# （空文件）
```

- [ ] **Step 5: 创建告警路由集成测试 — 覆盖列表 / 过滤 / 标记已处理**

```python
# stranger-air-sensor-api/tests/integration/test_alert_routes.py
# -*- coding: utf-8 -*-
from datetime import datetime

from src.models import StrangerAlert


def _seed(factory, **kwargs):
    """通过会话工厂直接写一条告警。"""
    gen = factory()
    session = next(gen)
    try:
        defaults = dict(
            device_type="wifi", device_mac="aa:bb:cc:dd:ee:ff",
            alert_level="high", risk_score=80, message="x",
            is_resolved=False,
        )
        defaults.update(kwargs)
        session.add(StrangerAlert(**defaults))
        session.commit()
    finally:
        session.close()


def test_list_alerts_returns_seeded(client, sqlite_session):
    _seed(sqlite_session, device_mac="11:22:33:44:55:66", alert_level="medium", risk_score=40)
    res = client.get("/api/alerts")
    assert res.status_code == 200
    data = res.get_json()
    assert len(data) == 1
    assert data[0]["device_mac"] == "11:22:33:44:55:66"
    assert data[0]["risk_score"] == 40


def test_list_alerts_filters_by_level(client, sqlite_session):
    _seed(sqlite_session, device_mac="aa", alert_level="high", risk_score=80)
    _seed(sqlite_session, device_mac="bb", alert_level="low", risk_score=10)
    res = client.get("/api/alerts?level=high")
    data = res.get_json()
    assert len(data) == 1
    assert data[0]["alert_level"] == "high"


def test_resolve_single_alert(client, sqlite_session):
    _seed(sqlite_session, id=1, device_mac="aa", alert_level="high", risk_score=80)
    res = client.post("/api/alerts/1/resolve")
    assert res.status_code == 200
    assert res.get_json()["is_resolved"] is True
    # 再次列出，默认不过滤 resolved，应能看到已处理项
    listed = client.get("/api/alerts").get_json()
    assert listed[0]["is_resolved"] is True


def test_resolve_unknown_alert_returns_404(client):
    res = client.post("/api/alerts/9999/resolve")
    assert res.status_code == 404


def test_resolve_all_alerts(client, sqlite_session):
    _seed(sqlite_session, device_mac="aa", alert_level="high", risk_score=80)
    _seed(sqlite_session, device_mac="bb", alert_level="medium", risk_score=40)
    res = client.post("/api/alerts/resolve-all")
    assert res.status_code == 200
    assert res.get_json()["updated"] == 2
    unresolved = client.get("/api/alerts?resolved=false").get_json()
    assert unresolved == []
```

- [ ] **Step 6: 验证告警路由集成测试**
Run: `cd stranger-air-sensor-api && python -m pytest tests/integration/test_alert_routes.py -q`
Expected:
  - Exit code: 0
  - Output contains: "5 passed"

- [ ] **Step 7: 提交**
Run: `git add stranger-air-sensor-api/src/api/alert_routes.py stranger-air-sensor-api/src/api/app.py stranger-air-sensor-api/src/api/routes.py stranger-air-sensor-api/tests/conftest.py stranger-air-sensor-api/tests/integration && git commit -m "feat(api): add /api/alerts query and resolution endpoints with integration tests"`

---

### Task 5: 修复 BLE 告警频道 bug + 接入统一评分

**Depends on:** Task 1, Task 2
**Files:**
- Modify: `stranger-air-sensor-api/src/api/ble_routes.py:1-115` (imports + alert block)

- [ ] **Step 1: 读取当前 BLE 告警块，确认待替换区间**

当前 `ble_routes.py:98-113` 用 `redis_client.publish('stranger_alerts', ...)`（复数频道），而 Dashboard 订阅的是 `stranger_alert`（单数），导致 BLE 告警被前端静默丢弃。本 Step 将其改为：复用服务做风险评分 + 持久化，并发布到正确频道。

- [ ] **Step 2: 在 ble_routes 顶部导入检测服务的评分与持久化函数**
文件: `stranger-air-sensor-api/src/api/ble_routes.py`（在现有 import 区块新增）

```python
# 在 stranger-air-sensor-api/src/api/ble_routes.py 现有 import 之后新增
from src.services.stranger_detection_service import (
    compute_risk_score, score_to_level, record_stranger_alert,
)
```

- [ ] **Step 3: 替换 BLE 新设备告警块 — 改用统一评分、持久化并修正频道名**
文件: `stranger-air-sensor-api/src/api/ble_routes.py:98-113`（替换整段 “Send stranger alerts for new BLE devices” 注释起的告警循环）

```python
# 替换 stranger-air-sensor-api/src/api/ble_routes.py:98-113 的 BLE 告警循环
            # Send stranger alerts for new BLE devices（复用统一评分 + 持久化 + 正确频道）
            now = datetime.now()
            for nd in new_devices:
                mac = nd['mac_address']
                score = compute_risk_score(
                    is_random=nd.get('is_random_mac', False),
                    signal_strength=nd.get('signal_strength'),
                    seen_days=0,
                    now=now,
                    vendor="",
                )
                level = score_to_level(score)
                message = f"🔵 新 BLE 设备 风险{score} — {mac}"
                record_stranger_alert(
                    session, 'ble', mac, level, score, message,
                    signal_strength=nd.get('signal_strength'),
                )
                try:
                    redis_client.publish('stranger_alert', json.dumps({  # 修正：单数频道
                        'device_type': 'ble',
                        'mac_address': mac,
                        'signal_strength': nd.get('signal_strength'),
                        'is_random_mac': nd.get('is_random_mac', False),
                        'alert_level': level,
                        'risk_score': score,
                        'message': message,
                        'timestamp': now.isoformat(),
                    }))
                except Exception as e:
                    logger.warning(f"BLE stranger alert failed: {e}")
```

- [ ] **Step 4: 验证 BLE 路由可导入、频道名为单数**
Run: `cd stranger-air-sensor-api && python -c "import src.api.ble_routes as m, inspect, re; src=inspect.getsource(m); assert \"'stranger_alert'\" in src and \"'stranger_alerts'\" not in src; print('channel ok')"`
Expected:
  - Exit code: 0
  - Output contains: "channel ok"

- [ ] **Step 5: 提交**
Run: `git add stranger-air-sensor-api/src/api/ble_routes.py && git commit -m "fix(api): publish BLE stranger alerts on correct channel and unify risk scoring"`

---

### Task 6: 前端告警页面 + 类型 / 客户端 / 导航集成

**Depends on:** Task 4
**Files:**
- Modify: `stranger-air-sensor-web/src/types/index.ts:1-17` (Device 字段), `:43-58` (Stats 字段), 末尾新增 StrangerAlert
- Modify: `stranger-air-sensor-web/src/api/client.ts:1,72-74` (import + 3 个方法)
- Create: `stranger-air-sensor-web/src/pages/Alerts.tsx`
- Modify: `stranger-air-sensor-web/src/App.tsx:2,4-10,39-46,53-61` (导航 + 路由)

- [ ] **Step 1: 扩展前端类型 — Device 驻留字段、Stats 未处理计数、新增 StrangerAlert**
文件: `stranger-air-sensor-web/src/types/index.ts:1-17`

```typescript
// 替换 stranger-air-sensor-web/src/types/index.ts:1-17 的 Device 接口
export interface Device {
  id: number;
  mac_address: string;
  oui_prefix: string | null;
  vendor: string;
  is_known: boolean;
  is_random_mac: boolean;
  cluster_id: number | null;
  last_signal_strength: number | null;
  is_online: boolean;
  wifi_count: number;
  duration_seconds: number;
  seen_count: number;
  seen_days: number;
  is_auto_whitelisted: boolean;
  first_seen: string | null;
  last_seen: string | null;
  create_time: string | null;
  update_time: string | null;
}
```

文件: `stranger-air-sensor-web/src/types/index.ts:43-58`（在 Stats 接口内 `today_new_count` 后新增一行）

```typescript
// 在 stranger-air-sensor-web/src/types/index.ts 的 Stats 接口中 today_new_count 之后插入
  unresolved_alert_count: number;
```

文件: `stranger-air-sensor-web/src/types/index.ts`（文件末尾追加）

```typescript
export interface StrangerAlert {
  id: number;
  device_type: 'wifi' | 'ble' | 'cellular';
  device_mac: string | null;
  alert_level: 'low' | 'medium' | 'high';
  risk_score: number;
  message: string | null;
  ssid: string | null;
  signal_strength: number | null;
  cluster_id: number | null;
  is_resolved: boolean;
  resolved_at: string | null;
  create_time: string | null;
  update_time: string | null;
}
```

- [ ] **Step 2: 在 API 客户端新增告警方法 — 列表 / 单条处理 / 全部处理**
文件: `stranger-air-sensor-web/src/api/client.ts:1`（import 追加 StrangerAlert）

```typescript
// 替换 stranger-air-sensor-web/src/api/client.ts:1 的 import，在类型列表末尾加 StrangerAlert
import type { Device, Wifi, BeaconPackage, Association, Stats, TimelineEvent, DeviceDetail, BLEDevice, DeviceCluster, DeviceClusterDetail, RadarDevice, CellTower, Sensor, Analytics, StrangerAlert } from '../types';
```

文件: `stranger-air-sensor-web/src/api/client.ts:72-74`（在 analytics 方法之后、闭合 `};` 之前新增）

```typescript
  // Alerts
  alerts: (params: { level?: string; device_type?: string; resolved?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.level) q.set('level', params.level);
    if (params.device_type) q.set('device_type', params.device_type);
    if (params.resolved !== undefined) q.set('resolved', params.resolved);
    if (params.limit) q.set('limit', String(params.limit));
    return fetchJSON<StrangerAlert[]>(`/api/alerts?${q.toString()}`);
  },
  resolveAlert: (id: number) =>
    postJSON<{ id: number; is_resolved: boolean }>(`/api/alerts/${id}/resolve`),
  resolveAllAlerts: () =>
    postJSON<{ updated: number }>('/api/alerts/resolve-all'),
```

- [ ] **Step 3: 创建告警页面 Alerts.tsx — 列表 / 过滤 / 处理 / WebSocket 实时刷新**

```tsx
// stranger-air-sensor-web/src/pages/Alerts.tsx
import { Card, Table, Tag, Button, Space, Segmented, message, Popconfirm } from 'antd';
import { WarningOutlined } from '@ant-design/icons';
import { useEffect, useState, useCallback } from 'react';
import { api } from '../api/client';
import { useWebSocket } from '../hooks/useWebSocket';
import type { StrangerAlert } from '../types';

const LEVEL_COLOR: Record<string, string> = { high: 'red', medium: 'orange', low: 'blue' };

export default function Alerts() {
  const { messages } = useWebSocket(['stranger_alert']);
  const [alerts, setAlerts] = useState<StrangerAlert[]>([]);
  const [filter, setFilter] = useState<string>('unresolved');
  const [loading, setLoading] = useState(false);

  const reload = useCallback(() => {
    setLoading(true);
    api.alerts(filter === 'unresolved' ? { resolved: 'false', limit: 200 }
              : filter === 'resolved' ? { resolved: 'true', limit: 200 }
              : { limit: 200 })
      .then(setAlerts)
      .catch(() => message.error('加载告警失败'))
      .finally(() => setLoading(false));
  }, [filter]);

  useEffect(() => { reload(); }, [reload]);

  // 收到新告警时刷新列表
  useEffect(() => {
    if (messages.some((m) => m.channel === 'stranger_alert')) reload();
  }, [messages, reload]);

  const handleResolve = async (id: number) => {
    await api.resolveAlert(id);
    message.success('已标记为已处理');
    reload();
  };

  const handleResolveAll = async () => {
    const { updated } = await api.resolveAllAlerts();
    message.success(`已处理 ${updated} 条`);
    reload();
  };

  return (
    <div style={{ padding: '24px 28px', minHeight: '100vh' }}>
      <Card
        title={
          <Space>
            <WarningOutlined style={{ color: '#ff4d4f' }} />
            <span style={{ fontSize: 14, letterSpacing: 0.5 }}>陌生人告警 / STRANGER ALERTS</span>
          </Space>
        }
        extra={
          <Space>
            <Segmented
              value={filter}
              onChange={(v) => setFilter(v as string)}
              options={[
                { label: '未处理', value: 'unresolved' },
                { label: '已处理', value: 'resolved' },
                { label: '全部', value: 'all' },
              ]}
            />
            <Popconfirm title="将全部未处理告警标记为已处理？" onConfirm={handleResolveAll}>
              <Button>全部处理</Button>
            </Popconfirm>
          </Space>
        }
      >
        <Table<StrangerAlert>
          rowKey="id"
          loading={loading}
          dataSource={alerts}
          pagination={{ pageSize: 20 }}
          size="small"
          columns={[
            {
              title: '等级', dataIndex: 'alert_level', width: 90,
              render: (v: string) => <Tag color={LEVEL_COLOR[v] || 'default'}>{v.toUpperCase()}</Tag>,
            },
            { title: '风险', dataIndex: 'risk_score', width: 70, sorter: (a, b) => a.risk_score - b.risk_score },
            { title: '类型', dataIndex: 'device_type', width: 80 },
            {
              title: 'MAC', dataIndex: 'device_mac', width: 170,
              render: (v) => <span style={{ fontFamily: 'var(--cyber-mono)', fontSize: 11 }}>{v}</span>,
            },
            { title: 'SSID', dataIndex: 'ssid', width: 140, ellipsis: true },
            {
              title: '信号', dataIndex: 'signal_strength', width: 80,
              render: (v) => (v != null ? `${v} dBm` : '-'),
            },
            { title: '消息', dataIndex: 'message', ellipsis: true },
            {
              title: '时间', dataIndex: 'update_time', width: 160,
              render: (v: string | null) => (v ? new Date(v).toLocaleString() : '-'),
            },
            {
              title: '操作', width: 100,
              render: (_, row) => (
                !row.is_resolved
                  ? <Button size="small" type="link" onClick={() => handleResolve(row.id)}>标记已处理</Button>
                  : <Tag color="green">已处理</Tag>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
```

- [ ] **Step 4: 在 App.tsx 注册告警页导航与路由**
文件: `stranger-air-sensor-web/src/App.tsx:2`（追加图标 import）

```typescript
// 替换 stranger-air-sensor-web/src/App.tsx:2 的图标 import 行，新增 WarningOutlined
import { DashboardOutlined, RadarChartOutlined, FieldTimeOutlined, LaptopOutlined, ApiOutlined, GlobalOutlined, WarningOutlined } from '@ant-design/icons';
```

文件: `stranger-air-sensor-web/src/App.tsx:4-10`（新增页面 import）

```typescript
// 在 stranger-air-sensor-web/src/App.tsx 的 CellTowers import 之后新增
import Alerts from './pages/Alerts';
```

文件: `stranger-air-sensor-web/src/App.tsx:18-20`（selectedKey 计算，让 /alerts 正确高亮）

```typescript
// 替换 stranger-air-sensor-web/src/App.tsx:18-20 的 selectedKey 计算
  const selectedKey = location.pathname.startsWith('/devices') ? '/devices' :
                      location.pathname.startsWith('/ble') ? '/ble' :
                      location.pathname.startsWith('/alerts') ? '/alerts' :
                      location.pathname;
```

文件: `stranger-air-sensor-web/src/App.tsx:39-46`（菜单项，在「仪表盘」之后插入「告警」）

```typescript
// 替换 stranger-air-sensor-web/src/App.tsx:39-46 的菜单 items（在仪表盘项后加告警项）
          items={[
            { key: '/', icon: <DashboardOutlined />, label: '仪表盘' },
            { key: '/alerts', icon: <WarningOutlined />, label: '告警' },
            { key: '/radar', icon: <RadarChartOutlined />, label: '设备雷达' },
            { key: '/devices', icon: <LaptopOutlined />, label: 'WiFi 设备' },
            { key: '/ble', icon: <ApiOutlined />, label: 'BLE 设备' },
            { key: '/cellular', icon: <GlobalOutlined />, label: '蜂窝基站' },
            { key: '/timeline', icon: <FieldTimeOutlined />, label: '时间线' },
          ]}
```

文件: `stranger-air-sensor-web/src/App.tsx:53-61`（路由，在 `/` 之后新增告警路由）

```typescript
// 替换 stranger-air-sensor-web/src/App.tsx:53-61 的 <Routes> 区块
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/alerts" element={<Alerts />} />
            <Route path="/radar" element={<Radar />} />
            <Route path="/devices" element={<Devices />} />
            <Route path="/devices/:id" element={<DeviceDetail />} />
            <Route path="/ble" element={<BLEDevices />} />
            <Route path="/cellular" element={<CellTowers />} />
            <Route path="/timeline" element={<Timeline />} />
          </Routes>
```

- [ ] **Step 5: 验证前端类型与构建**
Run: `cd stranger-air-sensor-web && npm run build`
Expected:
  - Exit code: 0
  - Output contains: "built in" 且 does NOT contain: "error TS"

- [ ] **Step 6: 提交**
Run: `git add stranger-air-sensor-web/src/types/index.ts stranger-air-sensor-web/src/api/client.ts stranger-air-sensor-web/src/pages/Alerts.tsx stranger-air-sensor-web/src/App.tsx && git commit -m "feat(web): add Alerts page with filtering, resolution, and live WebSocket updates"`

---

## 执行说明

- Task 1 是所有后续任务的基础，必须最先完成并应用迁移。
- Task 2 依赖 Task 1 的模型；其单测为纯函数测试，不依赖 Redis / Postgres，可在 CI 任意环境运行。
- Task 3、4、5 都依赖 Task 1+2，彼此独立，可并行。
- Task 6 依赖 Task 4 的 `/api/alerts` 接口契约（字段名已在 Task 4 与本页对齐）。

## 验证总表（按 Task 收尾各跑一次）

| 验证 | 命令 | 期望 |
|------|------|------|
| 迁移 | `cd stranger-air-sensor-api && alembic upgrade head` | `Running upgrade 009 -> 010` |
| 服务单测 | `cd stranger-air-sensor-api && python -m pytest tests/unit/test_stranger_detection.py -q` | `12 passed` |
| 告警集成测试 | `cd stranger-air-sensor-api && python -m pytest tests/integration/test_alert_routes.py -q` | `5 passed` |
| BLE 频道修正 | `python -c "...assert 'stranger_alert' ..."` | `channel ok` |
| 前端构建 | `cd stranger-air-sensor-web && npm run build` | `built in`，无 `error TS` |
