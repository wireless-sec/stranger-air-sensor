#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import os

from dotenv import load_dotenv

load_dotenv()


def _build_database_url() -> str:
    """从独立环境变量拼装 DATABASE_URL，优先使用 DATABASE_URL 直接传入"""
    direct_url = os.getenv("DATABASE_URL")
    if direct_url:
        return direct_url

    host = os.getenv("DB_HOST", "localhost")
    port = os.getenv("DB_PORT", "5432")
    user = os.getenv("DB_USER", "root")
    password = os.getenv("DB_PASSWORD", "nopasswd")
    name = os.getenv("DB_NAME", "stranger_air_sensor")
    return f"postgresql://{user}:{password}@{host}:{port}/{name}"


DATABASE_URL = _build_database_url()


def _build_redis_url() -> str:
    """从独立环境变量拼装 REDIS_URL，优先使用 REDIS_URL 直接传入"""
    direct_url = os.getenv("REDIS_URL")
    if direct_url:
        return direct_url

    host = os.getenv("REDIS_HOST", "localhost")
    port = os.getenv("REDIS_PORT", "6379")
    return f"redis://{host}:{port}/0"


REDIS_URL = _build_redis_url()
