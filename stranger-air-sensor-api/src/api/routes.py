# stranger-air-sensor-api/src/api/routes.py
from flask import jsonify, request
from sqlalchemy import desc, func

from src.db.device_database import get_session
from src.models import Device, Wifi, BeaconPackage, DeviceWifi


def register_routes(app):
    @app.route('/api/health', methods=['GET'])
    def health():
        return jsonify({'status': 'ok'})

    @app.route('/api/devices', methods=['GET'])
    def list_devices():
        limit = request.args.get('limit', 50, type=int)
        offset = request.args.get('offset', 0, type=int)
        session = next(get_session())
        try:
            devices = session.query(Device).order_by(desc(Device.update_time)).offset(offset).limit(limit).all()
            return jsonify([{
                'id': d.id,
                'mac_address': d.mac_address,
                'create_time': d.create_time.isoformat() if d.create_time else None,
                'update_time': d.update_time.isoformat() if d.update_time else None,
            } for d in devices])
        finally:
            session.close()

    @app.route('/api/devices/count', methods=['GET'])
    def count_devices():
        session = next(get_session())
        try:
            count = session.query(func.count(Device.id)).scalar()
            return jsonify({'count': count})
        finally:
            session.close()

    @app.route('/api/wifis', methods=['GET'])
    def list_wifis():
        limit = request.args.get('limit', 50, type=int)
        session = next(get_session())
        try:
            wifis = session.query(Wifi).order_by(desc(Wifi.last_active_time)).limit(limit).all()
            return jsonify([{
                'id': w.id,
                'ssid': w.ssid,
                'last_active_time': w.last_active_time.isoformat() if w.last_active_time else None,
                'create_time': w.create_time.isoformat() if w.create_time else None,
            } for w in wifis])
        finally:
            session.close()

    @app.route('/api/beacons', methods=['GET'])
    def list_beacons():
        limit = request.args.get('limit', 100, type=int)
        session = next(get_session())
        try:
            beacons = session.query(BeaconPackage).order_by(desc(BeaconPackage.create_time)).limit(limit).all()
            return jsonify([{
                'id': b.id,
                'ssid': b.ssid,
                'bssid': b.bssid,
                'capabilities': b.capabilities,
                'timestamp': b.timestamp,
                'beacon_interval': b.beacon_interval,
                'create_time': b.create_time.isoformat() if b.create_time else None,
            } for b in beacons])
        finally:
            session.close()

    @app.route('/api/associations', methods=['GET'])
    def list_associations():
        limit = request.args.get('limit', 50, type=int)
        session = next(get_session())
        try:
            assocs = session.query(DeviceWifi).order_by(desc(DeviceWifi.create_time)).limit(limit).all()
            result = []
            for a in assocs:
                device = session.query(Device).get(a.device_id)
                wifi = session.query(Wifi).get(a.wifi_id)
                result.append({
                    'id': a.id,
                    'device_mac': device.mac_address if device else None,
                    'wifi_ssid': wifi.ssid if wifi else None,
                    'create_time': a.create_time.isoformat() if a.create_time else None,
                })
            return jsonify(result)
        finally:
            session.close()

    @app.route('/api/stats', methods=['GET'])
    def stats():
        session = next(get_session())
        try:
            return jsonify({
                'device_count': session.query(func.count(Device.id)).scalar(),
                'wifi_count': session.query(func.count(Wifi.id)).scalar(),
                'beacon_count': session.query(func.count(BeaconPackage.id)).scalar(),
                'association_count': session.query(func.count(DeviceWifi.id)).scalar(),
            })
        finally:
            session.close()
