#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Sensor management routes — register, configure positions, list, delete."""
import json
import logging
from datetime import datetime, timedelta

from flask import jsonify, request
from sqlalchemy import desc

from src.db.device_database import get_session
from src.models import Sensor

logger = logging.getLogger(__name__)


def register_sensor_mgmt_routes(app):
    @app.route('/api/sensors', methods=['GET'])
    def list_sensors():
        """List all registered sensors with health status derived from heartbeat."""
        now = datetime.now()
        session = next(get_session())
        try:
            sensors = session.query(Sensor).order_by(desc(Sensor.update_time)).all()
            result = []
            for s in sensors:
                health = "offline"
                if s.last_heartbeat_at:
                    timeout = s.heartbeat_timeout_sec or 120
                    if (now - s.last_heartbeat_at).total_seconds() <= timeout:
                        health = "active"
                    else:
                        health = "stale"
                elif s.is_active:
                    health = "unknown"
                try:
                    caps = json.loads(s.capabilities) if s.capabilities else []
                except (TypeError, ValueError):
                    caps = []
                result.append({
                    'id': s.id,
                    'sensor_id': s.sensor_id,
                    'name': s.name,
                    'pos_x': s.pos_x,
                    'pos_y': s.pos_y,
                    'is_active': s.is_active,
                    'capabilities': caps,
                    'version': s.version,
                    'last_heartbeat_at': s.last_heartbeat_at.isoformat() if s.last_heartbeat_at else None,
                    'heartbeat_timeout_sec': s.heartbeat_timeout_sec,
                    'health': health,
                    'create_time': s.create_time.isoformat() if s.create_time else None,
                    'update_time': s.update_time.isoformat() if s.update_time else None,
                })
            return jsonify(result)
        finally:
            session.close()

    @app.route('/api/sensors', methods=['POST'])
    def register_sensor():
        """Register a new sensor or update existing one."""
        data = request.get_json()
        if not data or 'sensor_id' not in data:
            return jsonify({'error': 'Missing sensor_id'}), 400

        session = next(get_session())
        try:
            sensor = session.query(Sensor).filter(
                Sensor.sensor_id == data['sensor_id']
            ).first()

            if sensor:
                if 'name' in data:
                    sensor.name = data['name']
                if 'pos_x' in data:
                    sensor.pos_x = data['pos_x']
                if 'pos_y' in data:
                    sensor.pos_y = data['pos_y']
                sensor.update_time = datetime.now()
            else:
                sensor = Sensor(
                    sensor_id=data['sensor_id'],
                    name=data.get('name'),
                    pos_x=data.get('pos_x'),
                    pos_y=data.get('pos_y'),
                    is_active=True,
                )
                session.add(sensor)

            session.commit()
            return jsonify({
                'id': sensor.id,
                'sensor_id': sensor.sensor_id,
                'name': sensor.name,
                'pos_x': sensor.pos_x,
                'pos_y': sensor.pos_y,
            })
        except Exception as e:
            session.rollback()
            logger.error(f"Register sensor failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/sensors/<int:sensor_db_id>', methods=['DELETE'])
    def delete_sensor(sensor_db_id):
        """Delete a sensor registration."""
        session = next(get_session())
        try:
            sensor = session.query(Sensor).get(sensor_db_id)
            if not sensor:
                return jsonify({'error': 'Sensor not found'}), 404
            session.delete(sensor)
            session.commit()
            return jsonify({'deleted': True})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/sensors/capabilities', methods=['GET'])
    def list_required_capabilities():
        """探测系统所需的传感器能力清单，及每个能力已就绪的传感器数。"""
        REQUIRED = [
            {"key": "wifi_monitor", "label": "WiFi 监听（monitor mode）",
             "desc": "采集 802.11 Beacon/Probe，识别设备与陌生人"},
            {"key": "ble_scan", "label": "BLE 扫描",
             "desc": "采集蓝牙广播，识别 BLE 设备"},
            {"key": "cellular", "label": "蜂窝基站扫描",
             "desc": "采集 GSM/UMTS/LTE 基站，识别邻近蜂窝"},
        ]
        session = next(get_session())
        try:
            sensors = session.query(Sensor).all()
            ready = {key: [] for key in [r["key"] for r in REQUIRED]}
            for s in sensors:
                try:
                    caps = json.loads(s.capabilities) if s.capabilities else []
                except (TypeError, ValueError):
                    caps = []
                for cap in caps:
                    if cap in ready:
                        ready[cap].append(s.sensor_id)
            return jsonify([{
                "key": r["key"], "label": r["label"], "desc": r["desc"],
                "ready_count": len(ready[r["key"]]),
                "ready_sensors": ready[r["key"]],
            } for r in REQUIRED])
        finally:
            session.close()
