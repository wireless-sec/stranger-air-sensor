#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from datetime import datetime
from typing import Optional

from sqlalchemy import Integer, String, BigInteger, func
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class BeaconPackage(Base, TimestampMixin):
    """抓取到的 Beacon 帧"""
    __tablename__ = "beacon_packages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ssid: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    bssid: Mapped[str] = mapped_column(String(17), nullable=False, index=True)
    capabilities: Mapped[Optional[str]] = mapped_column(String, nullable=True)
    timestamp: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    beacon_interval: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    signal_strength: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    channel: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
