#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Cellular tower detection routes — sensor upload, query, and management."""
import json
import logging
from datetime import datetime

import redis
from flask import jsonify, request
from sqlalchemy import desc, func

from src.config import REDIS_URL
from src.db.device_database import get_session
from src.models import CellTower

logger = logging.getLogger(__name__)
redis_client = redis.from_url(REDIS_URL)


def register_cellular_routes(app):
    # ------------------------------------------------------------------
    # Sensor Upload
    # ------------------------------------------------------------------
    @app.route('/api/sensor/cellular', methods=['POST'])
    def upload_cellular():
        """Upload detected cell towers from sensor."""
        data = request.get_json()
        if not data or 'towers' not in data:
            return jsonify({'error': 'Missing towers field'}), 400

        session = next(get_session())
        try:
            processed = 0
            for t in data['towers']:
                arfcn = t.get('arfcn')
                pci = t.get('pci')
                frequency_hz = t.get('frequency_hz')
                source = t.get('source', 'unknown')

                # Deduplicate: match by arfcn+pci or frequency+pci
                existing = None
                if arfcn and pci:
                    existing = session.query(CellTower).filter(
                        CellTower.arfcn == arfcn,
                        CellTower.pci == pci,
                    ).first()
                elif frequency_hz and pci:
                    existing = session.query(CellTower).filter(
                        CellTower.frequency_hz == frequency_hz,
                        CellTower.pci == pci,
                    ).first()

                if existing:
                    existing.update_time = datetime.now()
                    if t.get('signal_strength') is not None:
                        existing.signal_strength = t['signal_strength']
                    if t.get('lac'):
                        existing.lac = t['lac']
                    if t.get('cell_id'):
                        existing.cell_id = t['cell_id']
                    if t.get('mcc'):
                        existing.mcc = t['mcc']
                    if t.get('mnc'):
                        existing.mnc = t['mnc']
                    if t.get('network_type'):
                        existing.network_type = t['network_type']
                else:
                    tower = CellTower(
                        mcc=t.get('mcc'),
                        mnc=t.get('mnc'),
                        lac=t.get('lac'),
                        cell_id=t.get('cell_id'),
                        arfcn=arfcn,
                        pci=pci,
                        band=t.get('band'),
                        frequency_hz=frequency_hz,
                        signal_strength=t.get('signal_strength'),
                        network_type=t.get('network_type'),
                        is_known=False,
                        source=source,
                    )
                    session.add(tower)

                try:
                    redis_client.publish('cellular', json.dumps({
                        'arfcn': arfcn,
                        'pci': pci,
                        'band': t.get('band'),
                        'signal_strength': t.get('signal_strength'),
                        'network_type': t.get('network_type'),
                        'frequency_hz': frequency_hz,
                    }))
                except Exception as e:
                    logger.warning(f"Redis publish failed: {e}")

                processed += 1

            session.commit()
            return jsonify({'processed': processed})
        except Exception as e:
            session.rollback()
            logger.error(f"Upload cellular failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    # ------------------------------------------------------------------
    # Cell Tower Query
    # ------------------------------------------------------------------
    @app.route('/api/cellular/towers', methods=['GET'])
    def list_towers():
        """List all detected cell towers."""
        limit = request.args.get('limit', 50, type=int)
        session = next(get_session())
        try:
            towers = session.query(CellTower).order_by(
                desc(CellTower.update_time)
            ).limit(limit).all()
            return jsonify([{
                'id': t.id,
                'mcc': t.mcc,
                'mnc': t.mnc,
                'lac': t.lac,
                'cell_id': t.cell_id,
                'arfcn': t.arfcn,
                'pci': t.pci,
                'band': t.band,
                'frequency_hz': t.frequency_hz,
                'signal_strength': t.signal_strength,
                'network_type': t.network_type,
                'is_known': t.is_known,
                'source': t.source,
                'create_time': t.create_time.isoformat() if t.create_time else None,
                'update_time': t.update_time.isoformat() if t.update_time else None,
            } for t in towers])
        finally:
            session.close()

    @app.route('/api/cellular/towers/<int:tower_id>', methods=['GET'])
    def get_tower(tower_id):
        """Get cell tower details."""
        session = next(get_session())
        try:
            t = session.query(CellTower).get(tower_id)
            if not t:
                return jsonify({'error': 'Tower not found'}), 404
            return jsonify({
                'id': t.id,
                'mcc': t.mcc,
                'mnc': t.mnc,
                'lac': t.lac,
                'cell_id': t.cell_id,
                'arfcn': t.arfcn,
                'pci': t.pci,
                'band': t.band,
                'frequency_hz': t.frequency_hz,
                'signal_strength': t.signal_strength,
                'network_type': t.network_type,
                'is_known': t.is_known,
                'source': t.source,
                'create_time': t.create_time.isoformat() if t.create_time else None,
                'update_time': t.update_time.isoformat() if t.update_time else None,
            })
        finally:
            session.close()

    @app.route('/api/cellular/towers/<int:tower_id>/mark-known', methods=['POST'])
    def mark_tower_known(tower_id):
        """Mark a cell tower as known legitimate."""
        session = next(get_session())
        try:
            t = session.query(CellTower).get(tower_id)
            if not t:
                return jsonify({'error': 'Tower not found'}), 404
            t.is_known = True
            session.commit()
            return jsonify({'id': t.id, 'is_known': True})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/cellular/towers/mark-all-known', methods=['POST'])
    def mark_all_towers_known():
        """Mark all current cell towers as known (baseline)."""
        session = next(get_session())
        try:
            updated = session.query(CellTower).filter(
                CellTower.is_known == False
            ).update({CellTower.is_known: True}, synchronize_session='fetch')
            session.commit()
            return jsonify({'updated': updated})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/cellular/stats', methods=['GET'])
    def cellular_stats():
        """Cell tower statistics."""
        session = next(get_session())
        try:
            total = session.query(func.count(CellTower.id)).scalar()
            known = session.query(func.count(CellTower.id)).filter(
                CellTower.is_known == True
            ).scalar()
            unknown = total - known
            return jsonify({
                'tower_count': total,
                'known_tower_count': known,
                'unknown_tower_count': unknown,
            })
        finally:
            session.close()
