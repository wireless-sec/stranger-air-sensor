# stranger-air-sensor-api/src/models/device.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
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
