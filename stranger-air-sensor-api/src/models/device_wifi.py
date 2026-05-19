#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from sqlalchemy import Integer, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class DeviceWifi(Base, TimestampMixin):
    """设备与 WiFi 的连接记录"""
    __tablename__ = "device_wifi"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_id: Mapped[int] = mapped_column(Integer, ForeignKey("devices.id"), nullable=False)
    wifi_id: Mapped[int] = mapped_column(Integer, ForeignKey("wifis.id"), nullable=False)
