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
from src.models import Device, Wifi, BeaconPackage, DeviceWifi

logger = logging.getLogger(__name__)
redis_client = redis.from_url(REDIS_URL)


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
        """批量上传 Probe Request 帧，upsert Device 和 DeviceWifi"""
        data = request.get_json()
        if not data or 'probes' not in data:
            return jsonify({'error': 'Missing probes field'}), 400

        session = next(get_session())
        try:
            processed = 0
            for p in data['probes']:
                mac_address = p.get('mac_address')
                if not mac_address:
                    continue

                device = session.query(Device).filter(
                    Device.mac_address == mac_address
                ).first()
                if device:
                    device.update_time = datetime.now()
                else:
                    device = Device(mac_address=mac_address)
                    session.add(device)
                    session.flush()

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
                        assoc = DeviceWifi(device_id=device.id, wifi_id=wifi.id)
                        session.add(assoc)

                try:
                    redis_client.publish('devices', json.dumps({
                        'mac_address': mac_address,
                        'ssid': ssid,
                        'signal_strength': p.get('signal_strength'),
                        'channel': p.get('channel'),
                    }))
                except Exception as e:
                    logger.warning(f"Redis publish failed: {e}")

                processed += 1

            session.commit()
            return jsonify({'processed': processed})
        except Exception as e:
            session.rollback()
            logger.error(f"Upload probes failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
