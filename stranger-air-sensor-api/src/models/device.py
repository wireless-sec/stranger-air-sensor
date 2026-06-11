# stranger-air-sensor-api/src/models/device.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from typing import Optional

from sqlalchemy import Integer, String, Boolean, ForeignKey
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
