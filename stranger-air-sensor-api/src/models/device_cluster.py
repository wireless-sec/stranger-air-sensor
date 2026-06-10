# stranger-air-sensor-api/src/models/device_cluster.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""DeviceCluster — 将多个随机 MAC 设备聚类为一个虚拟设备。"""
from typing import Optional

from sqlalchemy import Integer, String, Text, Boolean
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class DeviceCluster(Base, TimestampMixin):
    """一组被认为来自同一物理设备的随机 MAC 设备。"""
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
