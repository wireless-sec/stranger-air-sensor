#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from datetime import datetime
from typing import Optional

from sqlalchemy import Integer, String, Float, Boolean, Text, DateTime
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class Sensor(Base, TimestampMixin):
    """已注册的传感器节点"""
    __tablename__ = "sensors"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    sensor_id: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True, comment="Unique sensor identifier")
    name: Mapped[Optional[str]] = mapped_column(String(100), nullable=True, comment="Human-readable name")
    pos_x: Mapped[Optional[float]] = mapped_column(Float, nullable=True, comment="X position in meters (relative to origin)")
    pos_y: Mapped[Optional[float]] = mapped_column(Float, nullable=True, comment="Y position in meters (relative to origin)")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, comment="Whether this sensor is active")
    capabilities: Mapped[Optional[str]] = mapped_column(Text, nullable=False, server_default="[]", comment="JSON array of capability tags")
    last_heartbeat_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    heartbeat_timeout_sec: Mapped[int] = mapped_column(Integer, default=120, nullable=False)
    version: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    last_seen_sensor_type: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)
