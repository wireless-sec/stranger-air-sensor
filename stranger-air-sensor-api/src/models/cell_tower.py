#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from typing import Optional

from sqlalchemy import Integer, String, Boolean
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class CellTower(Base, TimestampMixin):
    """检测到的蜂窝基站"""
    __tablename__ = "cell_towers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    mcc: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Mobile Country Code")
    mnc: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Mobile Network Code")
    lac: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Location Area Code")
    cell_id: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Cell ID")
    arfcn: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Absolute RF Channel Number")
    pci: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Physical Cell ID (LTE)")
    band: Mapped[Optional[str]] = mapped_column(String(20), nullable=True, comment="Frequency band e.g. LTE-B1")
    frequency_hz: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Center frequency in Hz")
    signal_strength: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, comment="Signal strength in dBm")
    network_type: Mapped[Optional[str]] = mapped_column(String(10), nullable=True, comment="2G/3G/4G/5G")
    is_known: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, comment="Known legitimate tower")
    source: Mapped[Optional[str]] = mapped_column(String(20), nullable=True, comment="rtlsdr / modem / manual")
