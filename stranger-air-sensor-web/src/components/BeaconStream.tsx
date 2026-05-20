import { useEffect, useState, useRef } from 'react';
import { Badge, Space } from 'antd';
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
      setBeacons((prev) => [parsed, ...prev].slice(0, 300));
    } catch { /* ignore */ }
  }, [messages]);

  useEffect(() => {
    containerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [beacons]);

  return (
    <div>
      <div style={{ padding: '8px 16px', borderBottom: '1px solid var(--cyber-border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Space size={8}>
          <Badge status={connected ? 'success' : 'default'} />
          <span style={{ color: 'var(--cyber-text-dim)', fontSize: 11, fontFamily: 'var(--cyber-mono)' }}>
            {connected ? 'LIVE' : 'OFFLINE'}
          </span>
        </Space>
        <span style={{ color: 'var(--cyber-text-dim)', fontSize: 11, fontFamily: 'var(--cyber-mono)' }}>
          {beacons.length} records
        </span>
      </div>
      <div ref={containerRef} className="beacon-terminal" style={{
        fontFamily: 'var(--cyber-mono)',
        fontSize: 11.5,
        lineHeight: 1.7,
        color: 'var(--cyber-success)',
        background: 'var(--cyber-surface-alt)',
        padding: '10px 14px',
        maxHeight: 420,
        overflowY: 'auto',
      }}>
        {beacons.length === 0 && (
          <div style={{ color: 'var(--cyber-text-dim)', textAlign: 'center', padding: 40 }}>
            waiting for beacon data...
          </div>
        )}
        {beacons.map((b) => (
          <div key={b.id} className="fade-in" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            <span style={{ color: 'var(--cyber-text-dim)' }}>
              [{b.create_time ? dayjs(b.create_time).format('HH:mm:ss.SSS') : '--:--:--.---'}]
            </span>
            {' ▸ '}
            <span style={{ color: 'var(--cyber-primary)' }}>{b.bssid}</span>
            {' ssid='}
            <span style={{ color: 'var(--cyber-accent)' }}>"{b.ssid || '∅'}"</span>
            {' cap='}
            <span style={{ color: 'var(--cyber-secondary)' }}>{b.capabilities || '-'}</span>
            {' int='}
            <span style={{ color: 'var(--cyber-text-dim)' }}>{b.beacon_interval ?? '-'}ms</span>
          </div>
        ))}
      </div>
    </div>
  );
}
