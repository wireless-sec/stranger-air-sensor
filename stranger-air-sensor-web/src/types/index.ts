export interface Device {
  id: number;
  mac_address: string;
  oui_prefix: string | null;
  vendor: string;
  is_known: boolean;
  is_random_mac: boolean;
  cluster_id: number | null;
  last_signal_strength: number | null;
  is_online: boolean;
  wifi_count: number;
  duration_seconds: number;
  seen_count: number;
  seen_days: number;
  is_auto_whitelisted: boolean;
  first_seen: string | null;
  last_seen: string | null;
  create_time: string | null;
  update_time: string | null;
}

export interface Wifi {
  id: number;
  ssid: string;
  last_active_time: string | null;
  create_time: string | null;
}

export interface BeaconPackage {
  id: number;
  ssid: string | null;
  bssid: string;
  capabilities: string | null;
  timestamp: number | null;
  beacon_interval: number | null;
  create_time: string | null;
}

export interface Association {
  id: number;
  device_mac: string | null;
  wifi_ssid: string | null;
  create_time: string | null;
}

export interface Stats {
  device_count: number;
  known_count: number;
  stranger_count: number;
  random_mac_count: number;
  clustered_count: number;
  cluster_count: number;
  wifi_count: number;
  beacon_count: number;
  association_count: number;
  ble_device_count: number;
  ble_stranger_count: number;
  cell_tower_count: number;
  sensor_count: number;
  today_new_count: number;
  unresolved_alert_count: number;
}

export interface TimelineEvent {
  device_mac: string;
  is_known: boolean;
  is_random_mac: boolean;
  first_seen: string | null;
  last_seen: string | null;
  duration_seconds: number;
  is_online: boolean;
  connected_wifis: string[];
}

export interface DeviceDetail {
  id: number;
  mac_address: string;
  oui_prefix: string | null;
  is_known: boolean;
  is_random_mac: boolean;
  cluster_id: number | null;
  first_seen: string | null;
  last_seen: string | null;
  duration_seconds: number;
  is_online: boolean;
  wifi_count: number;
  connected_wifis: DeviceWifiConnection[];
  create_time: string | null;
  update_time: string | null;
}

export interface DeviceWifiConnection {
  ssid: string | null;
  wifi_id: number;
  connected_at: string | null;
  last_active: string | null;
}

export interface BLEDevice {
  id: number;
  mac_address: string;
  name: string | null;
  device_type: string | null;
  is_known: boolean;
  is_random_mac: boolean;
  last_signal_strength: number | null;
  is_online: boolean;
  duration_seconds: number;
  first_seen: string | null;
  last_seen: string | null;
  create_time: string | null;
  update_time: string | null;
}

export interface DeviceCluster {
  id: number;
  label: string;
  ssid_fingerprint: string;
  ie_fingerprint: string | null;
  vendor_guess: string | null;
  confidence: number;
  is_known: boolean;
  rotation_count: number;
  signal_min: number | null;
  signal_max: number | null;
  is_confirmed: boolean;
  member_count: number;
  create_time: string | null;
  update_time: string | null;
}

export interface DeviceClusterDetail extends DeviceCluster {
  members: Device[];
}

export interface RadarDevice {
  id: number;
  mac_address: string;
  type: 'wifi' | 'ble' | 'cellular';
  name?: string;
  is_known: boolean;
  is_random_mac: boolean;
  cluster_id?: number | null;
  signal_strength: number | null;
  is_online: boolean;
  last_seen: string | null;
  pos_x: number | null;
  pos_y: number | null;
  position_quality: 'triangulated' | 'bilateral' | null;
  sensor_count: number;
}

export interface CellTower {
  id: number;
  mcc: number | null;
  mnc: number | null;
  lac: number | null;
  cell_id: number | null;
  arfcn: number | null;
  pci: number | null;
  band: string | null;
  frequency_hz: number | null;
  signal_strength: number | null;
  network_type: string | null;
  is_known: boolean;
  source: string | null;
  create_time: string | null;
  update_time: string | null;
}

export interface Sensor {
  id: number;
  sensor_id: string;
  name: string | null;
  pos_x: number | null;
  pos_y: number | null;
  is_active: boolean;
  capabilities: string[];
  version: string | null;
  last_heartbeat_at: string | null;
  heartbeat_timeout_sec: number;
  health: 'active' | 'stale' | 'offline' | 'unknown';
  create_time: string | null;
  update_time: string | null;
}

/** 探测系统所需的传感器能力清单条目 */
export interface SensorCapability {
  key: string;
  label: string;
  desc: string;
  ready_count: number;
  ready_sensors: string[];
}

export interface Analytics {
  channel_distribution: { channel: number; count: number }[];
  signal_distribution: number[];
  signal_stats: { min: number; max: number; avg: number; median: number } | null;
  top_aps: { bssid: string; ssid: string | null; beacon_count: number; avg_signal: number }[];
  device_types: {
    total: number;
    real_mac: number;
    random_mac: number;
    known: number;
    unknown: number;
    with_signal: number;
  };
  network_counts: {
    distinct_ssids: number;
    distinct_bssids: number;
    total_beacons: number;
  };
}

export interface StrangerAlert {
  id: number;
  device_type: 'wifi' | 'ble' | 'cellular';
  device_mac: string | null;
  alert_level: 'low' | 'medium' | 'high';
  risk_score: number;
  message: string | null;
  ssid: string | null;
  signal_strength: number | null;
  cluster_id: number | null;
  is_resolved: boolean;
  resolved_at: string | null;
  create_time: string | null;
  update_time: string | null;
}
