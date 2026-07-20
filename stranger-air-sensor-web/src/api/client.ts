import type { Device, Wifi, BeaconPackage, Association, Stats, TimelineEvent, DeviceDetail, BLEDevice, DeviceCluster, DeviceClusterDetail, RadarDevice, CellTower, Sensor, SensorCapability, Analytics, StrangerAlert } from '../types';

const BASE_URL = import.meta.env.VITE_API_URL || '';

async function fetchJSON<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

async function postJSON<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export const api = {
  stats: () => fetchJSON<Stats>('/api/stats'),
  devices: (limit = 50) => fetchJSON<Device[]>(`/api/devices?limit=${limit}`),
  device: (id: number) => fetchJSON<DeviceDetail>(`/api/devices/${id}`),
  strangers: (limit = 50) => fetchJSON<Device[]>(`/api/devices/strangers?limit=${limit}`),
  wifis: (limit = 50) => fetchJSON<Wifi[]>(`/api/wifis?limit=${limit}`),
  beacons: (limit = 100) => fetchJSON<BeaconPackage[]>(`/api/beacons?limit=${limit}`),
  associations: (limit = 50) => fetchJSON<Association[]>(`/api/associations?limit=${limit}`),
  timeline: (limit = 100): Promise<TimelineEvent[]> =>
    fetchJSON<TimelineEvent[]>(`/api/timeline?limit=${limit}`),

  // Stranger management
  markKnown: (id: number) => postJSON<{ id: number; mac_address: string; is_known: boolean }>(`/api/devices/${id}/mark-known`),
  markKnownBatch: (ids: number[]) => postJSON<{ updated: number }>('/api/devices/mark-known-batch', { device_ids: ids }),
  markAllKnown: () => postJSON<{ updated: number }>('/api/devices/mark-all-known'),

  // BLE Devices
  bleDevices: (limit = 50, filter = 'all') =>
    fetchJSON<BLEDevice[]>(`/api/ble/devices?limit=${limit}&filter=${filter}`),
  markBLEKnown: (id: number) =>
    postJSON<{ id: number; mac_address: string; is_known: boolean }>(`/api/ble/devices/${id}/mark-known`),
  markAllBLEKnown: () =>
    postJSON<{ updated: number }>('/api/ble/devices/mark-all-known'),

  // Clusters
  clusters: () => fetchJSON<DeviceCluster[]>('/api/clusters'),
  cluster: (id: number) => fetchJSON<DeviceClusterDetail>(`/api/clusters/${id}`),
  renameCluster: (id: number, label: string) =>
    postJSON<{ id: number; label: string }>(`/api/clusters/${id}/rename`, { label }),
  confirmCluster: (id: number) =>
    postJSON<{ id: number; is_confirmed: boolean }>(`/api/clusters/${id}/confirm`),
  mergeCluster: (targetId: number, sourceId: number) =>
    postJSON<{ merged: boolean; target_id: number }>(`/api/clusters/${targetId}/merge`, { source_cluster_id: sourceId }),
  markClusterKnown: (id: number) =>
    postJSON<{ id: number; is_known: boolean; members_marked: number }>(`/api/clusters/${id}/mark-known`),

  // Radar
  radar: () => fetchJSON<RadarDevice[]>('/api/radar'),

  // Cellular
  cellTowers: (limit = 50) => fetchJSON<CellTower[]>(`/api/cellular/towers?limit=${limit}`),
  cellTower: (id: number) => fetchJSON<CellTower>(`/api/cellular/towers/${id}`),
  markTowerKnown: (id: number) =>
    postJSON<{ id: number; is_known: boolean }>(`/api/cellular/towers/${id}/mark-known`),
  markAllTowersKnown: () =>
    postJSON<{ updated: number }>('/api/cellular/towers/mark-all-known'),

  // Sensors
  sensors: () => fetchJSON<Sensor[]>('/api/sensors'),
  sensorCapabilities: () => fetchJSON<SensorCapability[]>('/api/sensors/capabilities'),
  registerSensor: (data: { sensor_id: string; name?: string; pos_x?: number; pos_y?: number }) =>
    postJSON<Sensor>('/api/sensors', data),
  deleteSensor: (id: number) =>
    postJSON<{ deleted: boolean }>(`/api/sensors/${id}`),
  // Analytics
  analytics: () => fetchJSON<Analytics>('/api/analytics'),

  // Alerts
  alerts: (params: { level?: string; device_type?: string; resolved?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.level) q.set('level', params.level);
    if (params.device_type) q.set('device_type', params.device_type);
    if (params.resolved !== undefined) q.set('resolved', params.resolved);
    if (params.limit) q.set('limit', String(params.limit));
    return fetchJSON<StrangerAlert[]>(`/api/alerts?${q.toString()}`);
  },
  resolveAlert: (id: number) =>
    postJSON<{ id: number; is_resolved: boolean }>(`/api/alerts/${id}/resolve`),
  resolveAllAlerts: () =>
    postJSON<{ updated: number }>('/api/alerts/resolve-all'),
};
