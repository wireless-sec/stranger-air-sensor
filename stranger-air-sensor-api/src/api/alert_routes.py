# stranger-air-sensor-api/src/api/alert_routes.py
# -*- coding: utf-8 -*-
"""Stranger alert query & resolution routes."""
import logging
from datetime import datetime

from flask import jsonify, request
from sqlalchemy import desc

from src.db.device_database import get_session
from src.models import StrangerAlert

logger = logging.getLogger(__name__)


def register_alert_routes(app):
    @app.route('/api/alerts', methods=['GET'])
    def list_alerts():
        """列出告警，支持 level / resolved / device_type / limit 过滤，最新优先。"""
        level = request.args.get('level')
        device_type = request.args.get('device_type')
        resolved = request.args.get('resolved')
        limit = request.args.get('limit', 100, type=int)

        session = next(get_session())
        try:
            q = session.query(StrangerAlert)
            if level:
                q = q.filter(StrangerAlert.alert_level == level)
            if device_type:
                q = q.filter(StrangerAlert.device_type == device_type)
            if resolved is not None and resolved != '':
                q = q.filter(StrangerAlert.is_resolved == (resolved.lower() == 'true'))
            alerts = q.order_by(desc(StrangerAlert.update_time)).limit(limit).all()
            return jsonify([{
                'id': a.id,
                'device_type': a.device_type,
                'device_mac': a.device_mac,
                'alert_level': a.alert_level,
                'risk_score': a.risk_score,
                'message': a.message,
                'ssid': a.ssid,
                'signal_strength': a.signal_strength,
                'cluster_id': a.cluster_id,
                'is_resolved': a.is_resolved,
                'resolved_at': a.resolved_at.isoformat() if a.resolved_at else None,
                'create_time': a.create_time.isoformat() if a.create_time else None,
                'update_time': a.update_time.isoformat() if a.update_time else None,
            } for a in alerts])
        finally:
            session.close()

    @app.route('/api/alerts/<int:alert_id>/resolve', methods=['POST'])
    def resolve_alert(alert_id):
        """标记单条告警为已处理。"""
        session = next(get_session())
        try:
            a = session.query(StrangerAlert).get(alert_id)
            if not a:
                return jsonify({'error': 'Alert not found'}), 404
            a.is_resolved = True
            a.resolved_at = datetime.now()
            session.commit()
            return jsonify({'id': a.id, 'is_resolved': True})
        except Exception as e:
            session.rollback()
            logger.error(f"Resolve alert failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/alerts/resolve-all', methods=['POST'])
    def resolve_all_alerts():
        """将所有未处理告警批量标记为已处理。"""
        session = next(get_session())
        try:
            updated = (
                session.query(StrangerAlert)
                .filter(StrangerAlert.is_resolved == False)  # noqa: E712
                .update({StrangerAlert.is_resolved: True,
                         StrangerAlert.resolved_at: datetime.now()},
                        synchronize_session='fetch')
            )
            session.commit()
            return jsonify({'updated': updated})
        except Exception as e:
            session.rollback()
            logger.error(f"Resolve all alerts failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
