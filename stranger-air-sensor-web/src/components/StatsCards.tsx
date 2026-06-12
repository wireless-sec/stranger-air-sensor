import { Card, Col, Row, Statistic } from 'antd';
import {
  DesktopOutlined,
  WifiOutlined,
  LinkOutlined,
  TeamOutlined,
  SafetyCertificateOutlined,
  ApiOutlined,
  GlobalOutlined,
  ClockCircleOutlined,
} from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Stats } from '../types';

const cards = [
  { key: 'device_count' as const, label: '检测设备', icon: DesktopOutlined, color: '#1677ff' },
  { key: 'known_count' as const, label: '已知设备', icon: SafetyCertificateOutlined, color: '#52c41a' },
  { key: 'stranger_count' as const, label: '陌生人', icon: TeamOutlined, color: '#fa8c16' },
  { key: 'cluster_count' as const, label: '聚类', icon: LinkOutlined, color: '#13c2c2' },
  { key: 'wifi_count' as const, label: 'WiFi AP', icon: WifiOutlined, color: '#722ed1' },
  { key: 'ble_device_count' as const, label: 'BLE 设备', icon: ApiOutlined, color: '#1890ff' },
  { key: 'cell_tower_count' as const, label: '蜂窝基站', icon: GlobalOutlined, color: '#722ed1' },
  { key: 'today_new_count' as const, label: '今日新设备', icon: ClockCircleOutlined, color: '#fa8c16' },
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
        <Col xs={12} sm={8} md={4} key={key}>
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
