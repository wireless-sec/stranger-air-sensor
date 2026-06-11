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
from src.models import Device, Wifi, BeaconPackage, DeviceWifi, DeviceCluster, SignalReading
from src.services.cluster_service import process_random_mac_device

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
                    # Update random MAC flag if changed
                    if is_random != device.is_random_mac:
                        device.is_random_mac = is_random
                    signal = p.get('signal_strength')
                    if signal is not None:
                        device.last_signal_strength = signal
                else:
                    # --- NEW DEVICE DETECTED ---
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
                        assoc = DeviceWifi(device_id=device.id, wifi_id=wifi.id)
                        session.add(assoc)

                # --- Stranger Detection + Clustering ---
                if is_new_device and not device.is_known:
                    signal = p.get('signal_strength')
                    is_random = device.is_random_mac

                    # For random MAC devices: try clustering
                    cluster_id = None
                    cluster_label = None
                    if is_random:
                        cluster_id = process_random_mac_device(
                            mac_address, ssid, signal, device
                        )
                        if cluster_id:
                            session.flush()
                            cluster = session.query(DeviceCluster).get(cluster_id)
                            if cluster:
                                cluster_label = cluster.label

                    alert = {
                        'mac_address': mac_address,
                        'ssid': ssid,
                        'signal_strength': signal,
                        'channel': p.get('channel'),
                        'is_random_mac': is_random,
                        'cluster_id': cluster_id,
                        'cluster_label': cluster_label,
                        'timestamp': datetime.now().isoformat(),
                    }

                    # Smart alert: different priorities for random vs real MAC
                    if is_random:
                        if cluster_id:
                            logger.info(
                                f"Random MAC clustered: {mac_address} -> {cluster_label} "
                                f"(signal={signal}dBm)"
                            )
                            alert['alert_level'] = 'low'
                            alert['message'] = f'🎲 随机MAC设备（已关联到 {cluster_label}）'
                        else:
                            logger.info(
                                f"New random MAC (unclustered): {mac_address} "
                                f"(signal={signal}dBm)"
                            )
                            alert['alert_level'] = 'medium'
                            alert['message'] = f'🎲 新随机MAC设备 — 可能是手机'
                    else:
                        logger.info(
                            f"Stranger with REAL MAC: {mac_address} "
                            f"(signal={signal}dBm) — HIGH PRIORITY"
                        )
                        alert['alert_level'] = 'high'
                        alert['message'] = f'🚨 真实MAC陌生人设备'

                    stranger_alerts.append(alert)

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
