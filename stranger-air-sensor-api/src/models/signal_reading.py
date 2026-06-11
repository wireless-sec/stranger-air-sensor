#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from typing import Optional

from sqlalchemy import Integer, String, Float, Index
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class SignalReading(Base, TimestampMixin):
    """每个传感器对每个设备的信号强度读数"""
    __tablename__ = "signal_readings"
    __table_args__ = (
        Index('ix_signal_readings_sensor_device', 'sensor_id', 'device_mac'),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sensor_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True, comment="Which sensor detected this")
    device_mac: Mapped[str] = mapped_column(String(17), nullable=False, index=True, comment="Device MAC address")
    signal_strength: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="RSSI in dBm")
    distance: Mapped[Optional[float]] = mapped_column(Float, nullable=True, comment="Estimated distance in meters")
