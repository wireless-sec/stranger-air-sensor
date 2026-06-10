#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""BLEDevice — 通过 BLE 扫描检测到的蓝牙设备。"""
from typing import Optional

from sqlalchemy import Integer, String, Boolean
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class BLEDevice(Base, TimestampMixin):
    """通过 BLE 扫描发现的蓝牙设备。"""
    __tablename__ = "ble_devices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    mac_address: Mapped[str] = mapped_column(String(17), unique=True, nullable=False, index=True)
    # 设备名称（来自 BLE广播，可能为空）
    name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    # BLE 设备类型（来自广播数据）
    device_type: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    # 是否为已知设备
    is_known: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # 是否为随机 MAC（BLE 也使用随机 MAC）
    is_random_mac: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # 最近一次信号强度 (dBm)
    last_signal_strength: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
