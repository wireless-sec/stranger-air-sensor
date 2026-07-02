#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""BLE device routes — data ingestion, listing, and management."""

import json
import logging
from datetime import datetime

import redis
from flask import jsonify, request
from sqlalchemy import desc, func

from src.config import REDIS_URL
from src.db.device_database import get_session
from src.models import BLEDevice
from src.services.stranger_detection_service import (
    compute_risk_score, score_to_level, record_stranger_alert,
)

logger = logging.getLogger(__name__)
redis_client = redis.from_url(REDIS_URL)


def _is_random_mac(mac_address: str) -> bool:
    """检测 BLE MAC 是否为随机地址（locally administered bit）。"""
    try:
        first_octet = int(mac_address.split(':')[0], 16)
        # Bit 1 of first octet = locally administered
        return bool(first_octet & 0x02)
    except (ValueError, IndexError):
        return False


def register_ble_routes(app):
    @app.route('/api/sensor/ble', methods=['POST'])
    def upload_ble():
        """批量上传 BLE 扫描数据。"""
        data = request.get_json()
        if not data or 'devices' not in data:
            return jsonify({'error': 'Missing devices field'}), 400

        session = next(get_session())
        try:
            processed = 0
            new_devices = []
            for d in data['devices']:
                mac_address = d.get('mac_address')
                if not mac_address:
                    continue

                name = d.get('name')
                device_type = d.get('device_type')
                signal = d.get('signal_strength')
                is_random = _is_random_mac(mac_address)

                device = session.query(BLEDevice).filter(
                    BLEDevice.mac_address == mac_address
                ).first()
                if device:
                    device.update_time = datetime.now()
                    if name:
                        device.name = name
                    if device_type:
                        device.device_type = device_type
                    if signal is not None:
                        device.last_signal_strength = signal
                else:
                    device = BLEDevice(
                        mac_address=mac_address,
                        name=name,
                        device_type=device_type,
                        is_random_mac=is_random,
                        last_signal_strength=signal,
                    )
                    session.add(device)
                    new_devices.append({
                        'mac_address': mac_address,
                        'name': name,
                        'device_type': device_type,
                        'signal_strength': signal,
                        'is_random_mac': is_random,
                    })

                # Redis publish for real-time updates
                try:
                    redis_client.publish('ble_devices', json.dumps({
                        'mac_address': mac_address,
                        'name': name,
                        'device_type': device_type,
                        'signal_strength': signal,
                        'is_random_mac': is_random,
                        'is_new': mac_address in [nd['mac_address'] for nd in new_devices],
                    }))
                except Exception as e:
                    logger.warning(f"Redis BLE publish failed: {e}")

                processed += 1

            session.commit()

            # Send stranger alerts for new BLE devices（复用统一评分 + 持久化 + 正确频道）
            now = datetime.now()
            for nd in new_devices:
                mac = nd['mac_address']
                score = compute_risk_score(
                    is_random=nd.get('is_random_mac', False),
                    signal_strength=nd.get('signal_strength'),
                    seen_days=0,
                    now=now,
                    vendor="",
                )
                level = score_to_level(score)
                label = nd.get('name') or mac
                message = f"🔵 新 BLE 设备 风险{score} — {label}"
                record_stranger_alert(
                    session, 'ble', mac, level, score, message,
                    signal_strength=nd.get('signal_strength'),
                )
                try:
                    redis_client.publish('stranger_alert', json.dumps({  # 修正：单数频道
                        'device_type': 'ble',
                        'mac_address': mac,
                        'name': nd.get('name'),
                        'signal_strength': nd.get('signal_strength'),
                        'is_random_mac': nd.get('is_random_mac', False),
                        'alert_level': level,
                        'risk_score': score,
                        'message': message,
                        'source': 'ble',
                        'timestamp': now.isoformat(),
                    }))
                except Exception as e:
                    logger.warning(f"BLE stranger alert failed: {e}")

            session.commit()
            return jsonify({'processed': processed, 'new': len(new_devices)})
        except Exception as e:
            session.rollback()
            logger.error(f"Upload BLE failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/ble/devices', methods=['GET'])
    def list_ble_devices():
        """列出所有 BLE 设备，支持过滤。"""
        limit = request.args.get('limit', 50, type=int)
        filter_type = request.args.get('filter', 'all')
        session = next(get_session())
        try:
            query = session.query(BLEDevice).order_by(desc(BLEDevice.update_time))
            if filter_type == 'strangers':
                query = query.filter(BLEDevice.is_known == False)
            elif filter_type == 'known':
                query = query.filter(BLEDevice.is_known == True)
            elif filter_type == 'random_mac':
                query = query.filter(BLEDevice.is_random_mac == True)
            devices = query.limit(limit).all()

            result = []
            for d in devices:
                first_seen = d.create_time
                last_seen = d.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                is_online = (last_seen and duration < 3600)
                result.append({
                    'id': d.id,
                    'mac_address': d.mac_address,
                    'name': d.name,
                    'device_type': d.device_type,
                    'is_known': d.is_known,
                    'is_random_mac': d.is_random_mac,
                    'last_signal_strength': d.last_signal_strength,
                    'is_online': is_online,
                    'duration_seconds': duration,
                    'first_seen': first_seen.isoformat() if first_seen else None,
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'create_time': d.create_time.isoformat() if d.create_time else None,
                    'update_time': d.update_time.isoformat() if d.update_time else None,
                })
            return jsonify(result)
        finally:
            session.close()

    @app.route('/api/ble/devices/<int:device_id>/mark-known', methods=['POST'])
    def mark_ble_device_known(device_id):
        """标记 BLE 设备为已知。"""
        session = next(get_session())
        try:
            d = session.query(BLEDevice).get(device_id)
            if not d:
                return jsonify({'error': 'BLE device not found'}), 404
            d.is_known = True
            session.commit()
            return jsonify({'id': d.id, 'mac_address': d.mac_address, 'is_known': True})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/ble/devices/mark-all-known', methods=['POST'])
    def mark_all_ble_known():
        """标记所有 BLE 设备为已知（基线快照）。"""
        session = next(get_session())
        try:
            updated = session.query(BLEDevice).filter(
                BLEDevice.is_known == False
            ).update({BLEDevice.is_known: True}, synchronize_session='fetch')
            session.commit()
            return jsonify({'updated': updated})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
