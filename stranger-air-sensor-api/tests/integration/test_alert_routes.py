# stranger-air-sensor-api/tests/integration/test_alert_routes.py
# -*- coding: utf-8 -*-
from datetime import datetime

from src.models import StrangerAlert


def _seed(factory, **kwargs):
    """通过会话工厂直接写一条告警。"""
    gen = factory()
    session = next(gen)
    try:
        defaults = dict(
            device_type="wifi", device_mac="aa:bb:cc:dd:ee:ff",
            alert_level="high", risk_score=80, message="x",
            is_resolved=False,
        )
        defaults.update(kwargs)
        session.add(StrangerAlert(**defaults))
        session.commit()
    finally:
        session.close()


def test_list_alerts_returns_seeded(client, sqlite_session):
    _seed(sqlite_session, device_mac="11:22:33:44:55:66", alert_level="medium", risk_score=40)
    res = client.get("/api/alerts")
    assert res.status_code == 200
    data = res.get_json()
    assert len(data) == 1
    assert data[0]["device_mac"] == "11:22:33:44:55:66"
    assert data[0]["risk_score"] == 40


def test_list_alerts_filters_by_level(client, sqlite_session):
    _seed(sqlite_session, device_mac="aa", alert_level="high", risk_score=80)
    _seed(sqlite_session, device_mac="bb", alert_level="low", risk_score=10)
    res = client.get("/api/alerts?level=high")
    data = res.get_json()
    assert len(data) == 1
    assert data[0]["alert_level"] == "high"


def test_resolve_single_alert(client, sqlite_session):
    _seed(sqlite_session, id=1, device_mac="aa", alert_level="high", risk_score=80)
    res = client.post("/api/alerts/1/resolve")
    assert res.status_code == 200
    assert res.get_json()["is_resolved"] is True
    # 再次列出，默认不过滤 resolved，应能看到已处理项
    listed = client.get("/api/alerts").get_json()
    assert listed[0]["is_resolved"] is True


def test_resolve_unknown_alert_returns_404(client):
    res = client.post("/api/alerts/9999/resolve")
    assert res.status_code == 404


def test_resolve_all_alerts(client, sqlite_session):
    _seed(sqlite_session, device_mac="aa", alert_level="high", risk_score=80)
    _seed(sqlite_session, device_mac="bb", alert_level="medium", risk_score=40)
    res = client.post("/api/alerts/resolve-all")
    assert res.status_code == 200
    assert res.get_json()["updated"] == 2
    unresolved = client.get("/api/alerts?resolved=false").get_json()
    assert unresolved == []
