# stranger-air-sensor-api/tests/integration/test_sensor_health.py
# -*- coding: utf-8 -*-
"""传感器心跳 / 健康状态 / 能力清单端点集成测试。"""
from datetime import datetime, timedelta

from src.models import Sensor


def _patch_session(monkeypatch, sqlite_session):
    from src.api import sensor_mgmt_routes, sensor_routes
    monkeypatch.setattr(sensor_mgmt_routes, "get_session", sqlite_session)
    monkeypatch.setattr(sensor_routes, "get_session", sqlite_session)


def test_heartbeat_creates_sensor_and_lists_active(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    res = client.post("/api/sensor/heartbeat", json={
        "sensor_id": "node-1",
        "capabilities": ["wifi_monitor"],
        "version": "1.0.0",
    })
    assert res.status_code == 200
    lst = client.get("/api/sensors").get_json()
    assert any(s["sensor_id"] == "node-1" and s["health"] == "active"
               and "wifi_monitor" in s["capabilities"] for s in lst)


def test_heartbeat_updates_existing(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    client.post("/api/sensor/heartbeat", json={"sensor_id": "n", "capabilities": ["ble_scan"]})
    client.post("/api/sensor/heartbeat", json={"sensor_id": "n", "capabilities": ["wifi_monitor", "cellular"]})
    lst = client.get("/api/sensors").get_json()
    s = next(x for x in lst if x["sensor_id"] == "n")
    assert set(s["capabilities"]) == {"wifi_monitor", "cellular"}


def test_stale_health_when_heartbeat_old(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    client.post("/api/sensor/heartbeat", json={"sensor_id": "old", "capabilities": ["wifi_monitor"]})
    gen = sqlite_session()
    sess = next(gen)
    try:
        row = sess.query(Sensor).filter(Sensor.sensor_id == "old").first()
        row.last_heartbeat_at = datetime.now() - timedelta(hours=1)
        sess.commit()
    finally:
        sess.close()
    lst = client.get("/api/sensors").get_json()
    s = next(x for x in lst if x["sensor_id"] == "old")
    assert s["health"] == "stale"


def test_capabilities_endpoint_reports_ready_count(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    client.post("/api/sensor/heartbeat", json={"sensor_id": "a", "capabilities": ["wifi_monitor"]})
    client.post("/api/sensor/heartbeat", json={"sensor_id": "b", "capabilities": ["wifi_monitor", "ble_scan"]})
    caps = client.get("/api/sensors/capabilities").get_json()
    by_key = {c["key"]: c for c in caps}
    assert by_key["wifi_monitor"]["ready_count"] == 2
    assert by_key["ble_scan"]["ready_count"] == 1
    assert by_key["cellular"]["ready_count"] == 0


def test_heartbeat_registers_position(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    res = client.post("/api/sensor/heartbeat", json={
        "sensor_id": "livingroom",
        "name": "客厅节点",
        "pos_x": 1.5,
        "pos_y": 2.0,
        "capabilities": ["wifi_monitor"],
    })
    assert res.status_code == 200
    body = res.get_json()
    assert body["pos_x"] == 1.5
    assert body["pos_y"] == 2.0
    lst = client.get("/api/sensors").get_json()
    s = next(x for x in lst if x["sensor_id"] == "livingroom")
    assert s["pos_x"] == 1.5 and s["pos_y"] == 2.0 and s["name"] == "客厅节点"


def test_heartbeat_updates_position(client, sqlite_session, monkeypatch):
    _patch_session(monkeypatch, sqlite_session)
    client.post("/api/sensor/heartbeat", json={"sensor_id": "n", "pos_x": 0.0, "pos_y": 0.0})
    client.post("/api/sensor/heartbeat", json={"sensor_id": "n", "pos_x": 3.3, "pos_y": 4.4})
    lst = client.get("/api/sensors").get_json()
    s = next(x for x in lst if x["sensor_id"] == "n")
    assert s["pos_x"] == 3.3 and s["pos_y"] == 4.4
