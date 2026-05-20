import type { Device, Wifi, BeaconPackage, Association, Stats, TimelineEvent, DeviceDetail } from '../types';

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:48297';

async function fetchJSON<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export const api = {
  stats: () => fetchJSON<Stats>('/api/stats'),
  devices: (limit = 50) => fetchJSON<Device[]>(`/api/devices?limit=${limit}`),
  device: (id: number) => fetchJSON<DeviceDetail>(`/api/devices/${id}`),
  wifis: (limit = 50) => fetchJSON<Wifi[]>(`/api/wifis?limit=${limit}`),
  beacons: (limit = 100) => fetchJSON<BeaconPackage[]>(`/api/beacons?limit=${limit}`),
  associations: (limit = 50) => fetchJSON<Association[]>(`/api/associations?limit=${limit}`),
  timeline: (limit = 100): Promise<TimelineEvent[]> =>
    fetchJSON<TimelineEvent[]>(`/api/timeline?limit=${limit}`),
};
