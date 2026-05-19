#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from datetime import datetime

from sqlalchemy import Integer, String, func
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class Wifi(Base, TimestampMixin):
    """已知 WiFi 网络"""
    __tablename__ = "wifis"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ssid: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    last_active_time: Mapped[datetime] = mapped_column(default=func.now())
