import { Card, Col, Row, Statistic } from 'antd';
import {
  DesktopOutlined,
  WifiOutlined,
  ThunderboltOutlined,
  LinkOutlined,
} from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Stats } from '../types';

const cards = [
  { key: 'device_count' as const, label: '检测设备', icon: DesktopOutlined, color: '#6cb4ee' },
  { key: 'wifi_count' as const, label: 'WiFi AP', icon: WifiOutlined, color: '#9b7af7' },
  { key: 'beacon_count' as const, label: '信标包', icon: ThunderboltOutlined, color: '#e8668a' },
  { key: 'association_count' as const, label: '关联数', icon: LinkOutlined, color: '#5fd496' },
];

export default function StatsCards() {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    api.stats().then(setStats).catch(() => {});
    const timer = setInterval(() => api.stats().then(setStats).catch(() => {}), 10000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Row gutter={[16, 16]}>
      {cards.map(({ key, label, icon: Icon, color }) => (
        <Col xs={12} sm={12} md={6} key={key}>
          <Card className="stat-card" style={{ textAlign: 'center' }} styles={{ body: { padding: '20px 16px' } }}>
            <Statistic
              title={label}
              value={stats?.[key] ?? '-'}
              prefix={<Icon style={{ color, marginRight: 6 }} />}
              valueStyle={{ color, fontSize: 26, fontFamily: 'var(--cyber-mono)', fontWeight: 700 }}
            />
          </Card>
        </Col>
      ))}
    </Row>
  );
}
