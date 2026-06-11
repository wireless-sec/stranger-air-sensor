import { Card, Row, Col, Tag, Typography } from 'antd';
import { RadarChartOutlined } from '@ant-design/icons';
import RadarView from '../components/RadarView';
import { useEffect, useState, useCallback } from 'react';
import { api } from '../api/client';
import type { RadarDevice } from '../types';

const { Text } = Typography;

export default function RadarPage() {
  const [devices, setDevices] = useState<RadarDevice[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchRadar = useCallback(() => {
    api.radar().then(setDevices).catch(() => {}).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchRadar();
    const timer = setInterval(fetchRadar, 5000);
    return () => clearInterval(timer);
  }, [fetchRadar]);

  const wifiDevices = devices.filter(d => d.type === 'wifi');
  const bleDevices = devices.filter(d => d.type === 'ble');
  const onlineDevices = devices.filter(d => d.is_online);
  const strangers = devices.filter(d => !d.is_known);

  return (
    <div style={{ padding: '24px 28px' }}>
      <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
        <RadarChartOutlined style={{ color: 'var(--cyber-primary)', fontSize: 22 }} />
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--cyber-text)' }}>
            设备雷达
          </h2>
          <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            实时信号强度雷达图 · RSSI 距离估算 · 5秒刷新
          </span>
        </div>
        <Tag color="blue" style={{ fontSize: 12 }}>
          共 {devices.length} 台设备
        </Tag>
      </div>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={18}>
          <Card
            loading={loading}
            styles={{ body: { padding: '16px 16px 32px', display: 'flex', justifyContent: 'center' } }}
          >
            <RadarView />
          </Card>
        </Col>
        <Col xs={24} xl={6}>
          <Card title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>设备统计</span>} style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 13 }}>WiFi 设备</Text>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#722ed1' }}>{wifiDevices.length}</Text>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 13 }}>BLE 设备</Text>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#1890ff' }}>{bleDevices.length}</Text>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 13 }}>在线</Text>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#52c41a' }}>{onlineDevices.length}</Text>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 13 }}>陌生人</Text>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: strangers.length > 0 ? '#ff4d4f' : '#52c41a' }}>{strangers.length}</Text>
              </div>
            </div>
          </Card>

          <Card title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>距离说明</span>}>
            <div style={{ fontSize: 12, color: 'var(--cyber-text-dim)', lineHeight: 2 }}>
              <div>🔴 中心 = 传感器位置</div>
              <div>📏 距离基于 RSSI 信号强度估算</div>
              <div>📡 近: -20 ~ -40 dBm</div>
              <div>📡 中: -40 ~ -60 dBm</div>
              <div>📡 远: -60 ~ -80 dBm</div>
              <div>📡 极远: -80 ~ -90 dBm</div>
              <div style={{ marginTop: 8, fontSize: 11, opacity: 0.7 }}>
                * 距离为估算值，实际受环境因素影响
              </div>
            </div>
          </Card>
        </Col>
      </Row>
    </div>
  );
}
