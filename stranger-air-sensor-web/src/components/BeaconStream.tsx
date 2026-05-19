import { useEffect, useState, useRef } from 'react';
import { Badge } from 'antd';
import { api } from '../api/client';
import { useWebSocket } from '../hooks/useWebSocket';
import type { BeaconPackage } from '../types';
import dayjs from 'dayjs';

export default function BeaconStream() {
  const [beacons, setBeacons] = useState<BeaconPackage[]>([]);
  const { messages, connected } = useWebSocket(['beacons']);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.beacons().then(setBeacons).catch(() => {});
  }, []);

  useEffect(() => {
    const beaconMsgs = messages.filter((m) => m.channel === 'beacons');
    if (beaconMsgs.length === 0) return;
    const latest = beaconMsgs[beaconMsgs.length - 1];
    try {
      const parsed = JSON.parse(latest.data as string) as BeaconPackage;
      setBeacons((prev) => [parsed, ...prev].slice(0, 200));
    } catch { /* ignore parse errors */ }
  }, [messages]);

  useEffect(() => {
    containerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [beacons]);

  return (
    <div>
      <div style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
        <Badge status={connected ? 'success' : 'default'} />
        <span style={{ color: '#6b6b80', fontSize: 12 }}>
          {connected ? '实时连接' : '离线'} | {beacons.length} 条记录
        </span>
      </div>
      <div ref={containerRef} className="beacon-stream">
        {beacons.map((b) => (
          <div key={b.id}>
            <span style={{ color: '#6b6b80' }}>[{b.create_time ? dayjs(b.create_time).format('HH:mm:ss.SSS') : '???'}]</span>
            {' BEACON >> '}
            <span style={{ color: '#00f0ff' }}>{b.bssid}</span>
            {' | SSID: '}
            <span style={{ color: '#7b2fff' }}>"{b.ssid || '-'}"</span>
            {' | CAP: '}
            <span style={{ color: '#ff00aa' }}>{b.capabilities || '-'}</span>
            {' | INT: '}
            <span>{b.beacon_interval ?? '-'}ms</span>
          </div>
        ))}
      </div>
    </div>
  );
}
