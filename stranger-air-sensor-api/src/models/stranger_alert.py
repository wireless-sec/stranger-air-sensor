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
