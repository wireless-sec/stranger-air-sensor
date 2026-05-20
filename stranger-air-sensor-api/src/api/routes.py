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
            result = []
            for d in devices:
                wifi_count = session.query(func.count(DeviceWifi.id)).filter(DeviceWifi.device_id == d.id).scalar()
                first_seen = d.create_time
                last_seen = d.update_time
                duration_seconds = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                is_online = (last_seen and duration_seconds < 3600)
                oui = d.mac_address[:8].upper() if d.mac_address else None
                result.append({
                    'id': d.id,
                    'mac_address': d.mac_address,
                    'oui_prefix': oui,
                    'is_online': is_online,
                    'wifi_count': wifi_count,
                    'duration_seconds': duration_seconds,
                    'first_seen': first_seen.isoformat() if first_seen else None,
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'create_time': d.create_time.isoformat() if d.create_time else None,
                    'update_time': d.update_time.isoformat() if d.update_time else None,
                })
            return jsonify(result)
        finally:
            session.close()

    @app.route('/api/devices/<int:device_id>', methods=['GET'])
    def get_device(device_id):
        session = next(get_session())
        try:
            d = session.query(Device).get(device_id)
            if not d:
                return jsonify({'error': 'Device not found'}), 404
            assocs = session.query(DeviceWifi).filter(DeviceWifi.device_id == d.id).order_by(desc(DeviceWifi.create_time)).all()
            wifi_list = []
            for a in assocs:
                wifi = session.query(Wifi).get(a.wifi_id)
                wifi_list.append({
                    'ssid': wifi.ssid if wifi else None,
                    'wifi_id': a.wifi_id,
                    'connected_at': a.create_time.isoformat() if a.create_time else None,
                    'last_active': wifi.last_active_time.isoformat() if wifi and wifi.last_active_time else None,
                })
            first_seen = d.create_time
            last_seen = d.update_time
            duration_seconds = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
            is_online = duration_seconds < 3600 if last_seen else False
            oui = d.mac_address[:8].upper() if d.mac_address else None
            wifi_count = len(assocs)
            return jsonify({
                'id': d.id,
                'mac_address': d.mac_address,
                'oui_prefix': oui,
                'first_seen': first_seen.isoformat() if first_seen else None,
                'last_seen': last_seen.isoformat() if last_seen else None,
                'duration_seconds': duration_seconds,
                'is_online': is_online,
                'wifi_count': wifi_count,
                'connected_wifis': wifi_list,
                'create_time': d.create_time.isoformat() if d.create_time else None,
                'update_time': d.update_time.isoformat() if d.update_time else None,
            })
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

    @app.route('/api/timeline', methods=['GET'])
    def timeline():
        limit = request.args.get('limit', 100, type=int)
        session = next(get_session())
        try:
            devices = session.query(Device).order_by(desc(Device.update_time)).limit(limit).all()
            events = []
            for d in devices:
                assocs = session.query(DeviceWifi).filter(DeviceWifi.device_id == d.id).all()
                wifi_names = []
                for a in assocs:
                    wifi = session.query(Wifi).get(a.wifi_id)
                    if wifi:
                        wifi_names.append(wifi.ssid)
                first_seen = d.create_time
                last_seen = d.update_time
                duration_seconds = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                is_online = duration_seconds < 3600 if last_seen else False
                events.append({
                    'device_mac': d.mac_address,
                    'first_seen': first_seen.isoformat() if first_seen else None,
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'duration_seconds': duration_seconds,
                    'is_online': is_online,
                    'connected_wifis': wifi_names,
                })
            return jsonify(events)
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
