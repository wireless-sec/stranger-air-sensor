# stranger-air-sensor-api/src/models/device_cluster.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""DeviceCluster — 将多个随机 MAC 设备聚类为一个虚拟设备。"""
from typing import Optional

from sqlalchemy import Integer, String, Text, Boolean, Float
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class DeviceCluster(Base, TimestampMixin):
    """一组被认为来自同一物理设备的随机 MAC 设备（虚拟设备）。"""
    __tablename__ = "device_clusters"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    label: Mapped[str] = mapped_column(String(100), nullable=False, default="未命名聚类")
    # 聚类的指纹：该聚类中所有设备探测过的 SSID 集合（逗号分隔）
    ssid_fingerprint: Mapped[str] = mapped_column(Text, nullable=False, default="")
    # 最后一次聚类的信号强度范围
    signal_min: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    signal_max: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # 是否已由用户确认
    is_confirmed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # --- v3：虚拟设备身份与置信度 ---
    # 跨 MAC 轮换仍稳定的 IE 指纹哈希（强锚点）
    ie_fingerprint: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # 厂商猜测（来自厂商 IE OUI / 成员 OUI）
    vendor_guess: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    # 该聚类"确为单一物理设备"的置信度 0..1
    confidence: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    # 聚类级已知：标记后传播到所有成员 MAC（含未来轮换的新 MAC）
    is_known: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # 最近一次序列号（用于序列连续性比对）
    last_sequence_number: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # 观察到的不同 MAC 数（轮换次数）
    rotation_count: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
