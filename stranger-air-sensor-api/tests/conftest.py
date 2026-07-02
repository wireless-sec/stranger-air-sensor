# stranger-air-sensor-api/tests/conftest.py
# -*- coding: utf-8 -*-
"""测试公共夹具：内存 SQLite 会话 + Flask 测试客户端。"""
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from src.models import Base


@pytest.fixture
def sqlite_session():
    """返回绑定到全新内存 SQLite（建好全部表）的 Session 工厂。"""
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)

    def factory():
        session = SessionLocal()
        try:
            yield session
        finally:
            session.close()

    return factory


@pytest.fixture
def client(sqlite_session, monkeypatch):
    """Flask 测试客户端，把所有路由模块的 get_session 指向内存 SQLite。"""
    from src.api import alert_routes, routes
    monkeypatch.setattr(alert_routes, "get_session", sqlite_session)
    monkeypatch.setattr(routes, "get_session", sqlite_session)
    from src.api.app import app
    app.config.update(TESTING=True)
    return app.test_client()
