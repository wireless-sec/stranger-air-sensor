# stranger-air-sensor-api/src/api/routes.py
import json
import logging
from datetime import datetime

import redis
from flask import jsonify, request
from sqlalchemy import desc, func, text

from src.config import REDIS_URL
from src.db.device_database import get_session
from src.models import Device, Wifi, BeaconPackage, DeviceWifi, BLEDevice, DeviceCluster, CellTower, Sensor, SignalReading, StrangerAlert
from src.services.triangulation import estimate_device_position
from src.services.oui_lookup import lookup_vendor

logger = logging.getLogger(__name__)
redis_client = redis.from_url(REDIS_URL)


def register_routes(app):
    @app.route('/api/health', methods=['GET'])
    def health():
        return jsonify({'status': 'ok'})

    # ------------------------------------------------------------------
    # Devices
    # ------------------------------------------------------------------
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
                vendor = lookup_vendor(oui[:8] if oui else "") if oui else ""
                result.append({
                    'id': d.id,
                    'mac_address': d.mac_address,
                    'oui_prefix': oui,
                    'vendor': vendor,
                    'is_known': d.is_known,
                    'is_random_mac': d.is_random_mac,
                    'last_signal_strength': d.last_signal_strength,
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
                'is_known': d.is_known,
                'is_random_mac': d.is_random_mac,
                'last_signal_strength': d.last_signal_strength,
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
            total = session.query(func.count(Device.id)).scalar()
            known = session.query(func.count(Device.id)).filter(Device.is_known == True).scalar()
            strangers = total - known
            random_mac = session.query(func.count(Device.id)).filter(Device.is_random_mac == True).scalar()
            return jsonify({
                'total': total,
                'known': known,
                'strangers': strangers,
                'random_mac': random_mac,
            })
        finally:
            session.close()

    # ------------------------------------------------------------------
    # Stranger management
    # ------------------------------------------------------------------
    @app.route('/api/devices/strangers', methods=['GET'])
    def list_strangers():
        """List all unknown (stranger) devices, most recently seen first."""
        limit = request.args.get('limit', 50, type=int)
        offset = request.args.get('offset', 0, type=int)
        session = next(get_session())
        try:
            devices = (
                session.query(Device)
                .filter(Device.is_known == False)
                .order_by(desc(Device.update_time))
                .offset(offset)
                .limit(limit)
                .all()
            )
            result = []
            for d in devices:
                first_seen = d.create_time
                last_seen = d.update_time
                duration_seconds = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                is_online = (last_seen and duration_seconds < 3600)
                oui = d.mac_address[:8].upper() if d.mac_address else None
                result.append({
                    'id': d.id,
                    'mac_address': d.mac_address,
                    'oui_prefix': oui,
                    'is_known': d.is_known,
                    'is_random_mac': d.is_random_mac,
                    'is_online': is_online,
                    'first_seen': first_seen.isoformat() if first_seen else None,
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'duration_seconds': duration_seconds,
                })
            return jsonify(result)
        finally:
            session.close()

    @app.route('/api/devices/<int:device_id>/mark-known', methods=['POST'])
    def mark_device_known(device_id):
        """Mark a single device as known."""
        session = next(get_session())
        try:
            d = session.query(Device).get(device_id)
            if not d:
                return jsonify({'error': 'Device not found'}), 404
            d.is_known = True
            session.commit()
            return jsonify({
                'id': d.id,
                'mac_address': d.mac_address,
                'is_known': d.is_known,
            })
        except Exception as e:
            session.rollback()
            logger.error(f"Mark device known failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/devices/mark-known-batch', methods=['POST'])
    def mark_devices_known_batch():
        """Mark multiple devices as known by IDs."""
        data = request.get_json()
        if not data or 'device_ids' not in data:
            return jsonify({'error': 'Missing device_ids field'}), 400
        device_ids = data['device_ids']
        if not isinstance(device_ids, list) or not device_ids:
            return jsonify({'error': 'device_ids must be a non-empty list'}), 400

        session = next(get_session())
        try:
            updated = (
                session.query(Device)
                .filter(Device.id.in_(device_ids), Device.is_known == False)
                .update({Device.is_known: True}, synchronize_session='fetch')
            )
            session.commit()
            return jsonify({'updated': updated})
        except Exception as e:
            session.rollback()
            logger.error(f"Batch mark-known failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/devices/mark-all-known', methods=['POST'])
    def mark_all_known():
        """Mark ALL current devices as known (baseline snapshot)."""
        session = next(get_session())
        try:
            updated = (
                session.query(Device)
                .filter(Device.is_known == False)
                .update({Device.is_known: True}, synchronize_session='fetch')
            )
            session.commit()
            logger.info(f"Marked {updated} devices as known (baseline)")
            return jsonify({'updated': updated})
        except Exception as e:
            session.rollback()
            logger.error(f"Mark-all-known failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    # ------------------------------------------------------------------
    # Wifis
    # ------------------------------------------------------------------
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

    # ------------------------------------------------------------------
    # Beacons
    # ------------------------------------------------------------------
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
                'signal_strength': b.signal_strength,
                'channel': b.channel,
                'create_time': b.create_time.isoformat() if b.create_time else None,
            } for b in beacons])
        finally:
            session.close()

    # ------------------------------------------------------------------
    # Associations
    # ------------------------------------------------------------------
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

    # ------------------------------------------------------------------
    # Timeline
    # ------------------------------------------------------------------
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
                    'is_known': d.is_known,
                    'is_random_mac': d.is_random_mac,
                    'first_seen': first_seen.isoformat() if first_seen else None,
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'duration_seconds': duration_seconds,
                    'is_online': is_online,
                    'connected_wifis': wifi_names,
                })
            return jsonify(events)
        finally:
            session.close()

    # ------------------------------------------------------------------
    # Radar
    # ------------------------------------------------------------------
    @app.route('/api/radar', methods=['GET'])
    def radar():
        """Return all devices with signal strength and estimated positions for radar."""
        session = next(get_session())
        try:
            # Load sensor positions for triangulation
            sensors = session.query(Sensor).filter(Sensor.is_active == True).all()
            sensor_positions = {s.sensor_id: (s.pos_x or 0, s.pos_y or 0) for s in sensors if s.pos_x is not None}

            devices = session.query(Device).order_by(desc(Device.update_time)).limit(100).all()
            ble_devices = session.query(BLEDevice).order_by(desc(BLEDevice.update_time)).limit(50).all()
            cell_towers = session.query(CellTower).order_by(desc(CellTower.update_time)).limit(30).all()
            result = []

            for d in devices:
                first_seen = d.create_time
                last_seen = d.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0

                # Get per-sensor readings for triangulation
                readings = session.query(SignalReading).filter(
                    SignalReading.device_mac == d.mac_address
                ).all()
                readings_by_sensor = {r.sensor_id: r.signal_strength for r in readings if r.signal_strength is not None}

                # Estimate position via triangulation
                pos = None
                position_quality = None
                if len(sensor_positions) >= 2 and len(readings_by_sensor) >= 2:
                    pos_result = estimate_device_position(readings_by_sensor, sensor_positions)
                    if pos_result:
                        pos = (pos_result[0], pos_result[1])
                        position_quality = pos_result[2]

                result.append({
                    'id': d.id,
                    'mac_address': d.mac_address,
                    'type': 'wifi',
                    'is_known': d.is_known,
                    'is_random_mac': d.is_random_mac,
                    'cluster_id': d.cluster_id,
                    'signal_strength': d.last_signal_strength,
                    'is_online': (last_seen and duration < 3600),
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'pos_x': pos[0] if pos else None,
                    'pos_y': pos[1] if pos else None,
                    'position_quality': position_quality,
                    'sensor_count': len(readings_by_sensor),
                })

            for b in ble_devices:
                first_seen = b.create_time
                last_seen = b.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                result.append({
                    'id': b.id,
                    'mac_address': b.mac_address,
                    'type': 'ble',
                    'name': b.name,
                    'is_known': b.is_known,
                    'is_random_mac': b.is_random_mac,
                    'signal_strength': b.last_signal_strength,
                    'is_online': (last_seen and duration < 3600),
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'pos_x': None,
                    'pos_y': None,
                    'position_quality': None,
                    'sensor_count': 0,
                })

            for t in cell_towers:
                first_seen = t.create_time
                last_seen = t.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                result.append({
                    'id': t.id,
                    'mac_address': f"TOWER-{t.arfcn or t.id}-{t.pci or 0}",
                    'type': 'cellular',
                    'name': t.band or t.network_type or 'Cell Tower',
                    'is_known': t.is_known,
                    'is_random_mac': False,
                    'signal_strength': t.signal_strength,
                    'is_online': (last_seen and duration < 3600),
                    'last_seen': last_seen.isoformat() if last_seen else None,
                    'pos_x': None,
                    'pos_y': None,
                    'position_quality': None,
                    'sensor_count': 0,
                })
            return jsonify(result)
        finally:
            session.close()

    # ------------------------------------------------------------------
    # Stats
    # ------------------------------------------------------------------
    @app.route('/api/stats', methods=['GET'])
    def stats():
        session = next(get_session())
        try:
            return jsonify({
                'device_count': session.query(func.count(Device.id)).scalar(),
                'known_count': session.query(func.count(Device.id)).filter(Device.is_known == True).scalar(),
                'stranger_count': session.query(func.count(Device.id)).filter(Device.is_known == False).scalar(),
                'random_mac_count': session.query(func.count(Device.id)).filter(Device.is_random_mac == True).scalar(),
                'clustered_count': session.query(func.count(Device.id)).filter(
                    Device.is_random_mac == True, Device.cluster_id != None
                ).scalar(),
                'cluster_count': session.query(func.count(DeviceCluster.id)).scalar(),
                'wifi_count': session.query(func.count(Wifi.id)).scalar(),
                'beacon_count': session.query(func.count(BeaconPackage.id)).scalar(),
                'association_count': session.query(func.count(DeviceWifi.id)).scalar(),
                'ble_device_count': session.query(func.count(BLEDevice.id)).scalar(),
                'ble_stranger_count': session.query(func.count(BLEDevice.id)).filter(BLEDevice.is_known == False).scalar(),
                'cell_tower_count': session.query(func.count(CellTower.id)).scalar(),
                'sensor_count': session.query(func.count(Sensor.id)).filter(Sensor.is_active == True, Sensor.pos_x != None).scalar(),
                'today_new_count': session.query(func.count(Device.id)).filter(Device.create_time >= datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)).scalar(),
                'unresolved_alert_count': session.query(func.count(StrangerAlert.id)).filter(
                    StrangerAlert.is_resolved == False  # noqa: E712
                ).scalar(),
            })
        finally:
            session.close()

    # ------------------------------------------------------------------
    # Analytics
    # ------------------------------------------------------------------
    @app.route('/api/analytics', methods=['GET'])
    def analytics():
        """Return analytics data derived from real sensor data."""
        session = next(get_session())
        try:
            # --- Channel utilization (from beacon data) ---
            channel_rows = session.execute(
                text('SELECT channel, count(*) as cnt FROM beacon_packages WHERE channel IS NOT NULL GROUP BY channel ORDER BY cnt DESC')
            ).fetchall()
            channel_dist = [{'channel': c, 'count': cnt} for c, cnt in channel_rows]

            # --- Signal distribution (from beacon data) ---
            signal_rows = session.execute(
                text('SELECT signal_strength FROM beacon_packages WHERE signal_strength IS NOT NULL ORDER BY signal_strength')
            ).fetchall()
            signal_values = [s[0] for s in signal_rows]

            # --- Top APs by beacon count ---
            top_aps = session.execute(
                text('SELECT bssid, ssid, count(*) as cnt, AVG(signal_strength)::int as avg_sig FROM beacon_packages GROUP BY bssid, ssid ORDER BY cnt DESC LIMIT 10')
            ).fetchall()
            top_ap_list = [{'bssid': b, 'ssid': s, 'beacon_count': c, 'avg_signal': a} for b, s, c, a in top_aps]

            # --- Device types ---
            device_type_counts = {
                'total': session.query(func.count(Device.id)).scalar(),
                'real_mac': session.query(func.count(Device.id)).filter(Device.is_random_mac == False).scalar(),
                'random_mac': session.query(func.count(Device.id)).filter(Device.is_random_mac == True).scalar(),
                'known': session.query(func.count(Device.id)).filter(Device.is_known == True).scalar(),
                'unknown': session.query(func.count(Device.id)).filter(Device.is_known == False).scalar(),
                'with_signal': session.query(func.count(Device.id)).filter(Device.last_signal_strength != None).scalar(),
            }

            # --- Signal stats ---
            sig_stats = session.execute(
                text('SELECT MIN(signal_strength), MAX(signal_strength), AVG(signal_strength)::int, PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY signal_strength)::int FROM beacon_packages WHERE signal_strength IS NOT NULL')
            ).fetchone()
            signal_stats = {
                'min': sig_stats[0],
                'max': sig_stats[1],
                'avg': sig_stats[2],
                'median': sig_stats[3],
            } if sig_stats and sig_stats[0] is not None else None

            # --- Distinct networks (SSIDs + BSSIDs) ---
            network_counts = {
                'distinct_ssids': session.execute(text('SELECT count(DISTINCT ssid) FROM beacon_packages WHERE ssid IS NOT NULL')).scalar(),
                'distinct_bssids': session.execute(text('SELECT count(DISTINCT bssid) FROM beacon_packages')).scalar(),
                'total_beacons': session.query(func.count(BeaconPackage.id)).scalar(),
            }

            return jsonify({
                'channel_distribution': channel_dist,
                'signal_distribution': signal_values,
                'signal_stats': signal_stats,
                'top_aps': top_ap_list,
                'device_types': device_type_counts,
                'network_counts': network_counts,
            })
        finally:
            session.close()

    # ------------------------------------------------------------------
    # Clusters
    # ------------------------------------------------------------------
    @app.route('/api/clusters', methods=['GET'])
    def list_clusters():
        """List all device clusters with member count."""
        session = next(get_session())
        try:
            clusters = session.query(DeviceCluster).order_by(desc(DeviceCluster.update_time)).all()
            result = []
            for c in clusters:
                member_count = session.query(func.count(Device.id)).filter(
                    Device.cluster_id == c.id
                ).scalar()
                result.append({
                    'id': c.id,
                    'label': c.label,
                    'ssid_fingerprint': c.ssid_fingerprint,
                    'ie_fingerprint': c.ie_fingerprint,
                    'vendor_guess': c.vendor_guess,
                    'confidence': c.confidence,
                    'is_known': c.is_known,
                    'rotation_count': c.rotation_count,
                    'signal_min': c.signal_min,
                    'signal_max': c.signal_max,
                    'is_confirmed': c.is_confirmed,
                    'member_count': member_count,
                    'create_time': c.create_time.isoformat() if c.create_time else None,
                    'update_time': c.update_time.isoformat() if c.update_time else None,
                })
            return jsonify(result)
        finally:
            session.close()

    @app.route('/api/clusters/<int:cluster_id>', methods=['GET'])
    def get_cluster(cluster_id):
        """Get cluster details with all member devices."""
        session = next(get_session())
        try:
            cluster = session.query(DeviceCluster).get(cluster_id)
            if not cluster:
                return jsonify({'error': 'Cluster not found'}), 404

            members = session.query(Device).filter(
                Device.cluster_id == cluster_id
            ).order_by(desc(Device.update_time)).all()

            member_list = []
            for d in members:
                first_seen = d.create_time
                last_seen = d.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                member_list.append({
                    'id': d.id,
                    'mac_address': d.mac_address,
                    'is_known': d.is_known,
                    'is_random_mac': d.is_random_mac,
                    'duration_seconds': duration,
                    'first_seen': first_seen.isoformat() if first_seen else None,
                    'last_seen': last_seen.isoformat() if last_seen else None,
                })

            return jsonify({
                'id': cluster.id,
                'label': cluster.label,
                'ssid_fingerprint': cluster.ssid_fingerprint,
                'ie_fingerprint': cluster.ie_fingerprint,
                'vendor_guess': cluster.vendor_guess,
                'confidence': cluster.confidence,
                'is_known': cluster.is_known,
                'rotation_count': cluster.rotation_count,
                'last_sequence_number': cluster.last_sequence_number,
                'signal_min': cluster.signal_min,
                'signal_max': cluster.signal_max,
                'is_confirmed': cluster.is_confirmed,
                'members': member_list,
                'member_count': len(member_list),
                'create_time': cluster.create_time.isoformat() if cluster.create_time else None,
                'update_time': cluster.update_time.isoformat() if cluster.update_time else None,
            })
        finally:
            session.close()

    @app.route('/api/clusters/<int:cluster_id>/rename', methods=['POST'])
    def rename_cluster(cluster_id):
        """Rename a cluster."""
        data = request.get_json()
        if not data or 'label' not in data:
            return jsonify({'error': 'Missing label'}), 400
        session = next(get_session())
        try:
            cluster = session.query(DeviceCluster).get(cluster_id)
            if not cluster:
                return jsonify({'error': 'Cluster not found'}), 404
            cluster.label = data['label']
            session.commit()
            return jsonify({'id': cluster.id, 'label': cluster.label})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/clusters/<int:cluster_id>/confirm', methods=['POST'])
    def confirm_cluster(cluster_id):
        """Mark cluster as confirmed (user verified this is one device)."""
        session = next(get_session())
        try:
            cluster = session.query(DeviceCluster).get(cluster_id)
            if not cluster:
                return jsonify({'error': 'Cluster not found'}), 404
            cluster.is_confirmed = True
            session.commit()
            return jsonify({'id': cluster.id, 'is_confirmed': True})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/clusters/<int:cluster_id>/mark-known', methods=['POST'])
    def mark_cluster_known(cluster_id):
        """标记聚类为已知，并把已知状态传播到全部当前成员 MAC。"""
        session = next(get_session())
        try:
            cluster = session.query(DeviceCluster).get(cluster_id)
            if not cluster:
                return jsonify({'error': 'Cluster not found'}), 404
            cluster.is_known = True
            updated = (
                session.query(Device)
                .filter(Device.cluster_id == cluster_id, Device.is_known == False)  # noqa: E712
                .update({Device.is_known: True}, synchronize_session='fetch')
            )
            session.commit()
            logger.info(f"Cluster {cluster_id} marked known, {updated} members propagated")
            return jsonify({'id': cluster.id, 'is_known': True, 'members_marked': updated})
        except Exception as e:
            session.rollback()
            logger.error(f"Mark cluster known failed: {e}")
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()

    @app.route('/api/clusters/<int:cluster_id>/merge', methods=['POST'])
    def merge_cluster(cluster_id):
        """Merge another cluster into this one (move all devices)."""
        data = request.get_json()
        if not data or 'source_cluster_id' not in data:
            return jsonify({'error': 'Missing source_cluster_id'}), 400
        source_id = data['source_cluster_id']
        session = next(get_session())
        try:
            target = session.query(DeviceCluster).get(cluster_id)
            source = session.query(DeviceCluster).get(source_id)
            if not target or not source:
                return jsonify({'error': 'Cluster not found'}), 404

            session.query(Device).filter(Device.cluster_id == source_id).update(
                {Device.cluster_id: cluster_id}
            )
            target_ssids = set(target.ssid_fingerprint.split(",")) if target.ssid_fingerprint else set()
            source_ssids = set(source.ssid_fingerprint.split(",")) if source.ssid_fingerprint else set()
            target.ssid_fingerprint = ",".join(sorted(target_ssids | source_ssids))
            session.delete(source)
            session.commit()
            return jsonify({'merged': True, 'target_id': cluster_id})
        except Exception as e:
            session.rollback()
            return jsonify({'error': str(e)}), 500
        finally:
            session.close()
