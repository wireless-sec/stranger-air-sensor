#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Sensor data ingestion routes — receives captured WiFi frames from sensors."""

import json
import logging
from datetime import datetime

import redis
from flask import jsonify, request
from sqlalchemy import desc

from src.config import REDIS_URL
from src.db.device_database import get_session
from src.models import Device, Wifi, BeaconPackage, DeviceWifi, DeviceCluster, SignalReading, Sensor
from src.services.mac_reconciliation_service import reconcile_random_mac
from src.services.stranger_detection_service import detect_stranger
from src.services.oui_lookup import lookup_vendor

logger = logging.getLogger(__name__)
redis_client = redis.from_url(REDIS_URL)

# ---------------------------------------------------------------------------
# Helper: detect if a MAC address is randomized (locally administered bit)
# ---------------------------------------------------------------------------
def _is_random_mac(mac_address: str) -> bool:
    """Check if the MAC has the locally-administered bit set (bit 1 of first byte)."""
    try:
        first_byte = int(mac_address.split(":")[0], 16)
        return bool(first_byte & 0x02)
    except (ValueError, IndexError):
        return False


def register_sensor_routes(app):
    @app.route('/api/sensor/beacons', methods=['POST'])
    def upload_beacons():
        """批量上传 Beacon 帧，同时更新 wifis 表"""
        data = request.get_json()
        if not data or 'beacons' not in data:
            return jsonify({'error': 'Missing beacons field'}), 400

        session = next(get_session())
        try:
            processed = 0
            for b in data['beacons']:
                ssid = b.get('ssid')
                bssid = b.get('bssid')
                if not bssid:
                    continue

                bp = BeaconPackage(
                    ssid=ssid,
                    bssid=bssid,
                    capabilities=b.get('capabilities'),
                    timestamp=b.get('timestamp'),
                    beacon_interval=b.get('beacon_interval'),
                    signal_strength=b.get('signal_strength'),
                    channel=b.get('channel'),
                )
                session.add(bp)

                if ssid:
                    wifi = session.query(Wifi).filter(Wifi.ssid == ssid).first()
                    if wifi:
                        wifi.last_active_time = datetime.now()
                    else:
                        wifi = Wifi(ssid=ssid)
                        session.add(wifi)

                try:
                    redis_client.publish('beacons', json.dumps({
                        'ssid': ssid,
                        'bssid': bssid,
                        'signal_strength': b.get('signal_strength'),
                        'channel': b.get('channel'),
                    }))
                except Exception as e:
                    logger.warning(f"Redis publish failed: {e}")

                processed += 1

            session.commit()
            return jsonify({'processed': processed})
        except Exception as e:
            session.rollback()
            logger.error(f"Upload beacons failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/sensor/probes', methods=['POST'])
    def upload_probes():
        """批量上传 Probe Request 帧，upsert Device，检测陌生人"""
        data = request.get_json()
        if not data or 'probes' not in data:
            return jsonify({'error': 'Missing probes field'}), 400

        sensor_id = data.get('sensor_id', 'default')

        session = next(get_session())
        try:
            processed = 0
            stranger_alerts = []

            for p in data['probes']:
                mac_address = p.get('mac_address')
                if not mac_address:
                    continue

                is_random = _is_random_mac(mac_address)
                is_new_device = False

                device = session.query(Device).filter(
                    Device.mac_address == mac_address
                ).first()
                if device:
                    device.update_time = datetime.now()
                    if is_random != device.is_random_mac:
                        device.is_random_mac = is_random
                    signal = p.get('signal_strength')
                    if signal is not None:
                        device.last_signal_strength = signal
                else:
                    is_new_device = True
                    device = Device(
                        mac_address=mac_address,
                        is_random_mac=is_random,
                        is_known=False,
                        last_signal_strength=p.get('signal_strength'),
                    )
                    session.add(device)
                    session.flush()

                # Record per-sensor signal reading for triangulation
                sig = p.get('signal_strength')
                if sig is not None:
                    distance = round(10 ** ((abs(sig) - 30) / 20), 1)
                    reading = session.query(SignalReading).filter(
                        SignalReading.sensor_id == sensor_id,
                        SignalReading.device_mac == mac_address,
                    ).first()
                    if reading:
                        reading.signal_strength = sig
                        reading.distance = distance
                        reading.update_time = datetime.now()
                    else:
                        session.add(SignalReading(
                            sensor_id=sensor_id,
                            device_mac=mac_address,
                            signal_strength=sig,
                            distance=distance,
                        ))

                ssid = p.get('ssid')
                if ssid:
                    wifi = session.query(Wifi).filter(Wifi.ssid == ssid).first()
                    if not wifi:
                        wifi = Wifi(ssid=ssid)
                        session.add(wifi)
                        session.flush()

                    existing = session.query(DeviceWifi).filter(
                        DeviceWifi.device_id == device.id,
                        DeviceWifi.wifi_id == wifi.id,
                    ).first()
                    if not existing:
                        session.add(DeviceWifi(device_id=device.id, wifi_id=wifi.id))

                # --- 随机 MAC 虚拟设备对齐（IE 指纹 / 序列号 / SSID / 信号 多特征概率聚类）---
                cluster_id = None
                cluster_label = None
                cluster_confidence = None
                if device.is_random_mac:
                    cluster_id, cluster_confidence = reconcile_random_mac(
                        session, device, mac_address, ssid, sig,
                        p.get("ie_fingerprint"), p.get("vendor_ouis") or [],
                        p.get("sequence_number"),
                    )
                    if cluster_id:
                        session.flush()
                        cluster = session.query(DeviceCluster).get(cluster_id)
                        if cluster:
                            cluster_label = cluster.label
                            cluster_confidence = cluster.confidence

                # --- 统一陌生人检测（驻留白名单 / 风险评分 / 消失后再告警 / 持久化）---
                vendor = lookup_vendor(mac_address[:8].upper()) if mac_address else ""
                alert_payload = detect_stranger(
                    session, device, mac_address, ssid, sig,
                    is_random=device.is_random_mac, is_new_device=is_new_device,
                    is_clustered=bool(cluster_id), cluster_label=cluster_label,
                    vendor=vendor, device_type="wifi",
                )
                if alert_payload:
                    alert_payload['channel'] = p.get('channel')
                    alert_payload['cluster_id'] = cluster_id
                    alert_payload['cluster_label'] = cluster_label
                    alert_payload['cluster_confidence'] = cluster_confidence
                    stranger_alerts.append(alert_payload)

                try:
                    redis_client.publish('devices', json.dumps({
                        'mac_address': mac_address,
                        'ssid': ssid,
                        'signal_strength': sig,
                        'channel': p.get('channel'),
                    }))
                except Exception as e:
                    logger.warning(f"Redis publish failed: {e}")

                processed += 1

            session.commit()

            # Publish stranger alerts AFTER commit (data is persisted)
            for alert in stranger_alerts:
                try:
                    redis_client.publish('stranger_alert', json.dumps(alert))
                except Exception as e:
                    logger.warning(f"Stranger alert publish failed: {e}")

            return jsonify({
                'processed': processed,
                'stranger_alerts': len(stranger_alerts),
            })
        except Exception as e:
            session.rollback()
            logger.error(f"Upload probes failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/sensor/heartbeat', methods=['POST'])
    def sensor_heartbeat():
        """传感器心跳：upsert 能力/版本/心跳时间/位置/名称。未注册则自动注册。"""
        data = request.get_json()
        if not data or 'sensor_id' not in data:
            return jsonify({'error': 'Missing sensor_id'}), 400

        sensor_id = data['sensor_id']
        caps = data.get('capabilities', [])
        version = data.get('version')
        # v-agent: 位置与名称（多节点三点定位的关键）
        pos_x = data.get('pos_x')
        pos_y = data.get('pos_y')
        name = data.get('name')

        session = next(get_session())
        try:
            sensor = session.query(Sensor).filter(Sensor.sensor_id == sensor_id).first()
            if sensor:
                sensor.last_heartbeat_at = datetime.now()
                sensor.version = version or sensor.version
                if caps:
                    sensor.capabilities = json.dumps(caps)
                # 位置/名称：仅当心跳携带时刷新（允许后续修改）
                if pos_x is not None:
                    sensor.pos_x = pos_x
                if pos_y is not None:
                    sensor.pos_y = pos_y
                if name:
                    sensor.name = name
            else:
                sensor = Sensor(
                    sensor_id=sensor_id,
                    name=name,
                    pos_x=pos_x,
                    pos_y=pos_y,
                    capabilities=json.dumps(caps) if caps else "[]",
                    version=version,
                    last_heartbeat_at=datetime.now(),
                    is_active=True,
                )
                session.add(sensor)
            session.commit()
            return jsonify({
                'ok': True,
                'sensor_id': sensor_id,
                'pos_x': sensor.pos_x,
                'pos_y': sensor.pos_y,
            })
        except Exception as e:
            session.rollback()
            logger.error(f"Heartbeat failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
