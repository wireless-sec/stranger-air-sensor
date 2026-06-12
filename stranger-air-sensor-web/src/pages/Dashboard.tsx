import { Card, Col, Row, Typography, Space, notification, Progress, Tag } from 'antd';
import { RadarChartOutlined, BarChartOutlined } from '@ant-design/icons';
import { useEffect, useRef, useState } from 'react';
import StatsCards from '../components/StatsCards';
import DeviceTable from '../components/DeviceTable';
import WifiTable from '../components/WifiTable';
import BeaconStream from '../components/BeaconStream';
import AssociationTable from '../components/AssociationTable';
import { useWebSocket } from '../hooks/useWebSocket';
import { api } from '../api/client';
import type { Analytics } from '../types';

const { Title, Text } = Typography;

export default function Dashboard() {
  const { messages } = useWebSocket(['beacons', 'devices', 'stranger_alert']);
  const notifiedMacs = useRef(new Set<string>());
  const [analytics, setAnalytics] = useState<Analytics | null>(null);

  useEffect(() => {
    api.analytics().then(setAnalytics).catch(() => {});
    const timer = setInterval(() => api.analytics().then(setAnalytics).catch(() => {}), 30000);
    return () => clearInterval(timer);
  }, []);

  // Listen for stranger alerts and show notification
  useEffect(() => {
    for (const msg of messages) {
      if (msg.channel !== 'stranger_alert') continue;
      try {
        const alert = typeof msg.data === 'string' ? JSON.parse(msg.data) : msg.data;
        const mac: string = alert.mac_address;
        if (!mac || notifiedMacs.current.has(mac)) continue;
        // Only notify once per MAC per session (avoid spam)
        notifiedMacs.current.add(mac);
        // Expire after 5 minutes so re-detection can alert again
        setTimeout(() => notifiedMacs.current.delete(mac), 5 * 60 * 1000);

        const level: string = alert.alert_level || 'medium';
        const messageText: string = alert.message || `新设备 ${mac}`;

        if (level === 'high') {
          // Real MAC stranger — urgent alert
          notification.error({
            message: '🚨 真实MAC陌生人',
            description: messageText,
            duration: 10,
            placement: 'topRight',
          });
        } else if (level === 'low') {
          // Clustered random MAC — info only
          notification.info({
            message: '🎲 随机MAC（已关联）',
            description: messageText,
            duration: 4,
            placement: 'topRight',
          });
        } else {
          // Unclustered random MAC — warning
          notification.warning({
            message: '🔍 新随机MAC设备',
            description: messageText,
            duration: 6,
            placement: 'topRight',
          });
        }
      } catch {
        // ignore parse errors
      }
    }
  }, [messages]);

  return (
    <div style={{ padding: '24px 28px', minHeight: '100vh' }}>
      <div style={{ marginBottom: 24, display: 'flex', alignItems: 'center', gap: 12 }}>
        <RadarChartOutlined style={{ color: 'var(--cyber-primary)', fontSize: 24 }} />
        <div>
          <Title level={4} style={{ margin: 0, color: 'var(--cyber-text)', fontWeight: 600 }}>
            Stranger Air Sensor
          </Title>
          <Text style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            无线信号监控仪表盘
          </Text>
        </div>
      </div>

      <StatsCards />

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={16}>
          <Card
            title={
              <Space>
                <span style={{ color: 'var(--cyber-success)', fontSize: 8 }}>&#9679;</span>
                <span style={{ fontSize: 12, letterSpacing: 0.5 }}>信标包流 / BEACON STREAM</span>
              </Space>
            }
            styles={{ body: { padding: 0 } }}
          >
            <BeaconStream />
          </Card>
        </Col>
        <Col xs={24} xl={8}>
          <Card
            title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>检测设备 / DEVICES</span>}
          >
            <DeviceTable />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={12}>
          <Card
            title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>WiFi 接入点 / ACCESS POINTS</span>}
          >
            <WifiTable />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card
            title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>设备-AP 关联 / ASSOCIATIONS</span>}
          >
            <AssociationTable />
          </Card>
        </Col>
      </Row>

      {/* Analytics Panel */}
      {analytics && (
        <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
          <Col xs={24} xl={12}>
            <Card
              title={
                <span style={{ fontSize: 12, letterSpacing: 0.5 }}>
                  <BarChartOutlined style={{ marginRight: 6 }} />
                  网络环境分析 / NETWORK ANALYTICS
                </span>
              }
            >
              <Row gutter={16}>
                <Col span={8} style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 24, fontFamily: 'var(--cyber-mono)', fontWeight: 700, color: 'var(--cyber-primary)' }}>
                    {analytics.network_counts.distinct_bssids}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--cyber-text-dim)' }}>发现AP</div>
                </Col>
                <Col span={8} style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 24, fontFamily: 'var(--cyber-mono)', fontWeight: 700, color: '#722ed1' }}>
                    {analytics.network_counts.distinct_ssids}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--cyber-text-dim)' }}>独立SSID</div>
                </Col>
                <Col span={8} style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 24, fontFamily: 'var(--cyber-mono)', fontWeight: 700, color: '#13c2c2' }}>
                    {analytics.network_counts.total_beacons}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--cyber-text-dim)' }}>Beacon帧</div>
                </Col>
              </Row>

              <div style={{ marginTop: 16 }}>
                <div style={{ fontSize: 11, color: 'var(--cyber-text-dim)', marginBottom: 8 }}>信道利用率</div>
                {analytics.channel_distribution.map((ch) => {
                  const pct = Math.round((ch.count / analytics.network_counts.total_beacons) * 100);
                  return (
                    <div key={ch.channel} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                      <Tag color="geekblue" style={{ fontSize: 10, width: 50, textAlign: 'center' }}>CH {ch.channel}</Tag>
                      <Progress
                        percent={pct}
                        size="small"
                        strokeColor={pct > 50 ? '#ff4d4f' : pct > 30 ? '#fa8c16' : '#52c41a'}
                        style={{ flex: 1, margin: 0 }}
                      />
                      <span style={{ fontSize: 10, fontFamily: 'var(--cyber-mono)', color: 'var(--cyber-text-dim)', width: 40, textAlign: 'right' }}>{ch.count}</span>
                    </div>
                  );
                })}
              </div>

              {analytics.signal_stats && (
                <div style={{ marginTop: 16 }}>
                  <div style={{ fontSize: 11, color: 'var(--cyber-text-dim)', marginBottom: 8 }}>信号强度统计 (Beacon)</div>
                  <Row gutter={8}>
                    <Col span={6} style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: 16, fontFamily: 'var(--cyber-mono)', color: '#ff4d4f' }}>{analytics.signal_stats.min}</div>
                      <div style={{ fontSize: 10, color: 'var(--cyber-text-dim)' }}>最弱 dBm</div>
                    </Col>
                    <Col span={6} style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: 16, fontFamily: 'var(--cyber-mono)', color: '#52c41a' }}>{analytics.signal_stats.max}</div>
                      <div style={{ fontSize: 10, color: 'var(--cyber-text-dim)' }}>最强 dBm</div>
                    </Col>
                    <Col span={6} style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: 16, fontFamily: 'var(--cyber-mono)', color: 'var(--cyber-primary)' }}>{analytics.signal_stats.avg}</div>
                      <div style={{ fontSize: 10, color: 'var(--cyber-text-dim)' }}>平均 dBm</div>
                    </Col>
                    <Col span={6} style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: 16, fontFamily: 'var(--cyber-mono)', color: '#722ed1' }}>{analytics.signal_stats.median}</div>
                      <div style={{ fontSize: 10, color: 'var(--cyber-text-dim)' }}>中位数 dBm</div>
                    </Col>
                  </Row>
                </div>
              )}
            </Card>
          </Col>

          <Col xs={24} xl={12}>
            <Card
              title={
                <span style={{ fontSize: 12, letterSpacing: 0.5 }}>
                  <BarChartOutlined style={{ marginRight: 6 }} />
                  设备构成 / DEVICE COMPOSITION
                </span>
              }
            >
              <Row gutter={16}>
                <Col span={12}>
                  <div style={{ fontSize: 11, color: 'var(--cyber-text-dim)', marginBottom: 8 }}>MAC 类型</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <div style={{ flex: 1, height: 20, background: 'rgba(22,119,255,0.1)', borderRadius: 4, overflow: 'hidden', display: 'flex' }}>
                      <div style={{
                        width: `${analytics.device_types.total > 0 ? (analytics.device_types.real_mac / analytics.device_types.total * 100) : 0}%`,
                        background: '#1677ff', height: '100%', transition: 'width 0.5s',
                      }} />
                    </div>
                    <span style={{ fontSize: 11, fontFamily: 'var(--cyber-mono)', color: '#1677ff', width: 30 }}>{analytics.device_types.real_mac}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1, height: 20, background: 'rgba(250,140,22,0.1)', borderRadius: 4, overflow: 'hidden', display: 'flex' }}>
                      <div style={{
                        width: `${analytics.device_types.total > 0 ? (analytics.device_types.random_mac / analytics.device_types.total * 100) : 0}%`,
                        background: '#fa8c16', height: '100%', transition: 'width 0.5s',
                      }} />
                    </div>
                    <span style={{ fontSize: 11, fontFamily: 'var(--cyber-mono)', color: '#fa8c16', width: 30 }}>{analytics.device_types.random_mac}</span>
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--cyber-text-dim)', marginTop: 4 }}>
                    <span style={{ color: '#1677ff' }}>■ 真实MAC</span> <span style={{ color: '#fa8c16', marginLeft: 8 }}>■ 随机MAC</span>
                  </div>
                </Col>
                <Col span={12}>
                  <div style={{ fontSize: 11, color: 'var(--cyber-text-dim)', marginBottom: 8 }}>设备状态</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <div style={{ flex: 1, height: 20, background: 'rgba(82,196,26,0.1)', borderRadius: 4, overflow: 'hidden', display: 'flex' }}>
                      <div style={{
                        width: `${analytics.device_types.total > 0 ? (analytics.device_types.known / analytics.device_types.total * 100) : 0}%`,
                        background: '#52c41a', height: '100%', transition: 'width 0.5s',
                      }} />
                    </div>
                    <span style={{ fontSize: 11, fontFamily: 'var(--cyber-mono)', color: '#52c41a', width: 30 }}>{analytics.device_types.known}</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <div style={{ flex: 1, height: 20, background: 'rgba(255,77,79,0.1)', borderRadius: 4, overflow: 'hidden', display: 'flex' }}>
                      <div style={{
                        width: `${analytics.device_types.total > 0 ? (analytics.device_types.unknown / analytics.device_types.total * 100) : 0}%`,
                        background: '#ff4d4f', height: '100%', transition: 'width 0.5s',
                      }} />
                    </div>
                    <span style={{ fontSize: 11, fontFamily: 'var(--cyber-mono)', color: '#ff4d4f', width: 30 }}>{analytics.device_types.unknown}</span>
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--cyber-text-dim)', marginTop: 4 }}>
                    <span style={{ color: '#52c41a' }}>■ 已知</span> <span style={{ color: '#ff4d4f', marginLeft: 8 }}>■ 未知</span>
                  </div>
                </Col>
              </Row>

              <div style={{ marginTop: 16 }}>
                <div style={{ fontSize: 11, color: 'var(--cyber-text-dim)', marginBottom: 8 }}>信号最强的接入点</div>
                {analytics.top_aps.slice(0, 5).map((ap) => (
                  <div key={ap.bssid} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--cyber-border)' }}>
                    <div>
                      <span style={{ fontFamily: 'var(--cyber-mono)', fontSize: 11, color: 'var(--cyber-text)' }}>{ap.bssid}</span>
                      {ap.ssid && <Tag color="blue" style={{ fontSize: 10, marginLeft: 6 }}>{ap.ssid}</Tag>}
                    </div>
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                      <span style={{ fontSize: 10, color: 'var(--cyber-text-dim)' }}>{ap.beacon_count}帧</span>
                      <Tag color={ap.avg_signal > -60 ? 'green' : ap.avg_signal > -70 ? 'blue' : 'orange'} style={{ fontSize: 10 }}>
                        {ap.avg_signal} dBm
                      </Tag>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </Col>
        </Row>
      )}
    </div>
  );
}
