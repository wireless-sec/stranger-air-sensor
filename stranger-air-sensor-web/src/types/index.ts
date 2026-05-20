export interface Device {
  id: number;
  mac_address: string;
  oui_prefix: string | null;
  is_online: boolean;
  wifi_count: number;
  duration_seconds: number;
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
  wifi_count: number;
  beacon_count: number;
  association_count: number;
}

export interface TimelineEvent {
  device_mac: string;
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
