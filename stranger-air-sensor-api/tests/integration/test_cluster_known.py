# stranger-air-sensor-api/tests/integration/test_cluster_known.py
# -*- coding: utf-8 -*-
from src.models import Device, DeviceCluster


def _seed(factory, cluster_id=None, mac="aa:bb:cc:dd:ee:ff", is_known=False):
    gen = factory()
    session = next(gen)
    try:
        if cluster_id is None:
            c = DeviceCluster(label="c1", ssid_fingerprint="", confidence=1.0)
            session.add(c); session.flush()
            cluster_id = c.id
        session.add(Device(mac_address=mac, is_random_mac=True, is_known=is_known, cluster_id=cluster_id))
        session.commit()
        return cluster_id
    finally:
        session.close()


def test_mark_cluster_known_propagates_to_members(client, sqlite_session):
    cid = _seed(sqlite_session, mac="11:22:33:44:55:66", is_known=False)
    res = client.post(f"/api/clusters/{cid}/mark-known")
    assert res.status_code == 200
    body = res.get_json()
    assert body["is_known"] is True
    assert body["members_marked"] == 1
    # 验证成员确实被标记
    gen = sqlite_session()
    s = next(gen)
    try:
        dev = s.query(Device).filter(Device.mac_address == "11:22:33:44:55:66").first()
        assert dev.is_known is True
        assert dev.cluster_id == cid
    finally:
        s.close()


def test_mark_unknown_cluster_returns_404(client):
    res = client.post("/api/clusters/9999/mark-known")
    assert res.status_code == 404
