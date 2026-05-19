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

const iconMap = {
  device_count: <DesktopOutlined />,
  wifi_count: <WifiOutlined />,
  beacon_count: <ThunderboltOutlined />,
  association_count: <LinkOutlined />,
};

const colorMap = {
  device_count: '#00f0ff',
  wifi_count: '#7b2fff',
  beacon_count: '#ff00aa',
  association_count: '#00ff88',
};

const labelMap = {
  device_count: '检测设备',
  wifi_count: 'WiFi AP',
  beacon_count: '信标包',
  association_count: '关联数',
};

export default function StatsCards() {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    api.stats().then(setStats).catch(() => {});
    const timer = setInterval(() => api.stats().then(setStats).catch(() => {}), 10000);
    return () => clearInterval(timer);
  }, []);

  const keys = Object.keys(labelMap) as (keyof Stats)[];

  return (
    <Row gutter={[16, 16]}>
      {keys.map((key) => (
        <Col xs={12} sm={12} md={6} key={key}>
          <Card className="neon-border" style={{ textAlign: 'center' }}>
            <Statistic
              title={<span style={{ color: '#6b6b80' }}>{labelMap[key]}</span>}
              value={stats?.[key] ?? '-'}
              prefix={<span style={{ color: colorMap[key] }}>{iconMap[key]}</span>}
              valueStyle={{ color: colorMap[key], fontSize: 28, fontFamily: 'JetBrains Mono, monospace' }}
            />
          </Card>
        </Col>
      ))}
    </Row>
  );
}
