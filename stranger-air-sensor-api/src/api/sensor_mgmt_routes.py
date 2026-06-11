#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Sensor management routes — register, configure positions, list, delete."""
import logging
from datetime import datetime

from flask import jsonify, request
from sqlalchemy import desc

from src.db.device_database import get_session
from src.models import Sensor

logger = logging.getLogger(__name__)


def register_sensor_mgmt_routes(app):
    @app.route('/api/sensors', methods=['GET'])
    def list_sensors():
        """List all registered sensors."""
        session = next(get_session())
        try:
            sensors = session.query(Sensor).order_by(desc(Sensor.update_time)).all()
            return jsonify([{
                'id': s.id,
                'sensor_id': s.sensor_id,
                'name': s.name,
                'pos_x': s.pos_x,
                'pos_y': s.pos_y,
                'is_active': s.is_active,
                'create_time': s.create_time.isoformat() if s.create_time else None,
                'update_time': s.update_time.isoformat() if s.update_time else None,
            } for s in sensors])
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
