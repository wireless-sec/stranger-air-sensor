import { useEffect, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Card, Descriptions, Tag, Space, Button, Spin, Empty, Row, Col,
  Timeline, message,
} from 'antd';
import {
  ArrowLeftOutlined, WifiOutlined, ClockCircleOutlined,
  LoginOutlined, LogoutOutlined, LaptopOutlined,
  CheckCircleOutlined, StopOutlined, FieldTimeOutlined,
  SafetyCertificateOutlined, TeamOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';
import { api } from '../api/client';
import type { DeviceDetail } from '../types';

dayjs.extend(duration);
dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}分${Math.round(seconds % 60)}秒`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const rh = h % 24;
    return `${d}天${rh}时${m}分`;
  }
  return `${h}时${m}分`;
}

function formatRelativeTime(t: string | null): string {
  if (!t) return '-';
  const diff = dayjs().diff(dayjs(t), 'second');
  if (diff < 60) return '刚刚';
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
  return `${Math.floor(diff / 86400)}天前`;
}

export default function DeviceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [device, setDevice] = useState<DeviceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const fetchDevice = useCallback(() => {
    if (!id) return;
    const deviceId = parseInt(id, 10);
    api.device(deviceId)
      .then(setDevice)
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    fetchDevice();
  }, [fetchDevice]);

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  if (error || !device) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Empty description="设备不存在" />
        <Button type="primary" onClick={() => navigate('/devices')} style={{ marginTop: 16 }}>
          返回设备列表
        </Button>
      </div>
    );
  }

  const timelineItems = [
    {
      color: 'green',
      dot: <LoginOutlined style={{ fontSize: 14 }} />,
      children: (
        <div>
          <div style={{ fontWeight: 500, fontSize: 13, color: 'var(--cyber-text)' }}>设备首次出现</div>
          <div style={{ color: 'var(--cyber-text-dim)', fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>
            {device.first_seen ? dayjs(device.first_seen).format('YYYY-MM-DD HH:mm:ss') : '-'}
            <span style={{ marginLeft: 8 }}>{device.first_seen ? `(${formatRelativeTime(device.first_seen)})` : ''}</span>
          </div>
        </div>
      ),
    },
    ...(device.connected_wifis.length > 0 ? device.connected_wifis.map((wifi) => ({
      color: 'purple' as const,
      dot: <WifiOutlined style={{ fontSize: 14 }} />,
      children: (
        <div>
          <div style={{ fontWeight: 500, fontSize: 13, color: 'var(--cyber-text)' }}>
            关联 WiFi: <Tag color="#722ed1" style={{ fontFamily: 'var(--cyber-mono)', fontSize: 11, margin: 0 }}>{wifi.ssid || '未知'}</Tag>
          </div>
          <div style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            连接于: <span style={{ fontFamily: 'var(--cyber-mono)' }}>{wifi.connected_at ? dayjs(wifi.connected_at).format('YYYY-MM-DD HH:mm:ss') : '-'}</span>
            {wifi.last_active && (
              <span style={{ marginLeft: 12 }}>
                AP最后活跃: <span style={{ fontFamily: 'var(--cyber-mono)' }}>{formatRelativeTime(wifi.last_active)}</span>
              </span>
            )}
          </div>
        </div>
      ),
    })) : []),
    {
      color: device.is_online ? 'green' : 'red',
      dot: device.is_online ? <CheckCircleOutlined style={{ fontSize: 14 }} /> : <LogoutOutlined style={{ fontSize: 14 }} />,
      children: (
        <div>
          <div style={{ fontWeight: 500, fontSize: 13, color: 'var(--cyber-text)' }}>
            {device.is_online ? '当前在线' : '设备已离线'}
          </div>
          <div style={{ color: 'var(--cyber-text-dim)', fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>
            {device.is_online
              ? `最近活动: ${device.last_seen ? dayjs(device.last_seen).fromNow() : '-'}`
              : `最后活动: ${device.last_seen ? dayjs(device.last_seen).format('YYYY-MM-DD HH:mm:ss') : '-'}`
            }
          </div>
        </div>
      ),
    },
  ];

  return (
    <div style={{ padding: '24px 28px', maxWidth: 960 }}>
      <Button
        type="text"
        icon={<ArrowLeftOutlined />}
        onClick={() => navigate('/devices')}
        style={{ marginBottom: 16, color: 'var(--cyber-text-dim)', padding: 0 }}
      >
        返回设备列表
      </Button>

      {/* Header */}
      <div style={{ marginBottom: 24, display: 'flex', alignItems: 'center', gap: 16 }}>
        <div style={{
          width: 48, height: 48, borderRadius: 12,
          background: device.is_online ? 'rgba(82,196,26,0.08)' : 'rgba(255,77,79,0.08)',
          border: `1.5px solid ${device.is_online ? 'rgba(82,196,26,0.3)' : 'rgba(255,77,79,0.3)'}`,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <LaptopOutlined style={{ fontSize: 22, color: device.is_online ? '#52c41a' : '#ff4d4f' }} />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 2 }}>
            <span style={{ fontFamily: 'var(--cyber-mono)', fontSize: 18, fontWeight: 600, color: 'var(--cyber-text)' }}>
              {device.mac_address}
            </span>
            <Tag icon={device.is_online ? <CheckCircleOutlined /> : <StopOutlined />} color={device.is_online ? 'success' : 'error'}>
              {device.is_online ? '在线' : '离线'}
            </Tag>
            {device.is_known ? (
              <Tag color="green"><SafetyCertificateOutlined style={{ marginRight: 4 }} />已知</Tag>
            ) : (
              <Tag color="orange"><TeamOutlined style={{ marginRight: 4 }} />陌生人</Tag>
            )}
            {device.is_random_mac ? (
              <Tag color="purple">🎲 随机MAC</Tag>
            ) : (
              <Tag color="blue">📱 真实MAC</Tag>
            )}
          </div>
          <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            OUI: {device.oui_prefix || '未知'} | 设备 ID: {device.id}
          </span>
        </div>
      </div>

      <Row gutter={16} style={{ marginBottom: 20 }}>
        <Col span={6}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <div style={{ color: 'var(--cyber-text-dim)', fontSize: 11, marginBottom: 4, letterSpacing: 0.5 }}>首次出现</div>
            <div style={{ fontFamily: 'var(--cyber-mono)', fontSize: 13, fontWeight: 500, color: 'var(--cyber-text)' }}>
              {device.first_seen ? dayjs(device.first_seen).format('MM-DD HH:mm') : '-'}
            </div>
            <div style={{ color: 'var(--cyber-text-dim)', fontSize: 10, marginTop: 2 }}>
              {device.first_seen ? formatRelativeTime(device.first_seen) : ''}
            </div>
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <div style={{ color: 'var(--cyber-text-dim)', fontSize: 11, marginBottom: 4, letterSpacing: 0.5 }}>最近活动</div>
            <div style={{ fontFamily: 'var(--cyber-mono)', fontSize: 13, fontWeight: 500, color: 'var(--cyber-text)' }}>
              {device.last_seen ? dayjs(device.last_seen).fromNow() : '-'}
            </div>
            <div style={{ color: 'var(--cyber-text-dim)', fontSize: 10, marginTop: 2 }}>
              {device.last_seen ? dayjs(device.last_seen).format('HH:mm:ss') : ''}
            </div>
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <div style={{ color: 'var(--cyber-text-dim)', fontSize: 11, marginBottom: 4, letterSpacing: 0.5 }}>在线时长</div>
            <div style={{ fontFamily: 'var(--cyber-mono)', fontSize: 13, fontWeight: 500, color: 'var(--cyber-primary)' }}>
              {formatDuration(device.duration_seconds)}
            </div>
            <div style={{ color: 'var(--cyber-text-dim)', fontSize: 10, marginTop: 2 }}>
              {device.duration_seconds >= 3600 ? `${(device.duration_seconds / 3600).toFixed(1)}小时` : ''}
            </div>
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <div style={{ color: 'var(--cyber-text-dim)', fontSize: 11, marginBottom: 4, letterSpacing: 0.5 }}>关联WiFi</div>
            <div style={{ fontFamily: 'var(--cyber-mono)', fontSize: 13, fontWeight: 500, color: '#722ed1' }}>
              {device.wifi_count} 个
            </div>
            <div style={{ color: 'var(--cyber-text-dim)', fontSize: 10, marginTop: 2 }}>
              {device.wifi_count > 0 ? `${device.connected_wifis.filter(w => w.ssid).map(w => w.ssid).join(', ')}` : '无关联'}
            </div>
          </Card>
        </Col>
      </Row>

      {/* Detailed info */}
      <Card
        title={<span style={{ fontSize: 13, fontWeight: 600 }}>设备详情</span>}
        style={{ marginBottom: 16 }}
        styles={{ body: { padding: 0 } }}
      >
        <Descriptions
          column={2}
          size="small"
          labelStyle={{ color: 'var(--cyber-text-dim)', fontSize: 12, fontWeight: 500, padding: '12px 16px', background: 'var(--cyber-surface-alt)' }}
          contentStyle={{ fontSize: 13, padding: '12px 16px' }}
        >
          <Descriptions.Item label="MAC 地址">
            <Tag style={{ fontFamily: 'var(--cyber-mono)', fontSize: 12, background: 'rgba(22,119,255,0.06)', borderColor: 'rgba(22,119,255,0.2)', color: '#1677ff' }}>
              {device.mac_address}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label="OUI 前缀">
            <span style={{ fontFamily: 'var(--cyber-mono)' }}>{device.oui_prefix || '未知'}</span>
          </Descriptions.Item>
          <Descriptions.Item label="当前状态">
            <Tag icon={device.is_online ? <CheckCircleOutlined /> : <StopOutlined />} color={device.is_online ? 'success' : 'error'}>
              {device.is_online ? '在线活跃' : '已离线'}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label="身份">
            <Space size={8}>
              {device.is_known ? (
                <Tag color="green"><SafetyCertificateOutlined style={{ marginRight: 4 }} />已知设备</Tag>
              ) : (
                <>
                  <Tag color="orange"><TeamOutlined style={{ marginRight: 4 }} />陌生人</Tag>
                  <Button
                    type="link"
                    size="small"
                    icon={<SafetyCertificateOutlined />}
                    onClick={async () => {
                      try {
                        await api.markKnown(device.id);
                        message.success('已标记为已知设备');
                        fetchDevice();
                      } catch { message.error('标记失败'); }
                    }}
                    style={{ color: '#52c41a', padding: 0, fontSize: 12 }}
                  >
                    标记为已知
                  </Button>
                </>
              )}
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="MAC 类型">
            {device.is_random_mac ? (
              <Tag color="purple">🎲 随机MAC（隐私保护）</Tag>
            ) : (
              <Tag color="blue">📱 真实MAC</Tag>
            )}
          </Descriptions.Item>
          <Descriptions.Item label="关联 WiFi 数量">
            <Space size={4}>
              <WifiOutlined style={{ color: '#722ed1', fontSize: 12 }} />
              <span style={{ fontWeight: 500 }}>{device.wifi_count}</span>
              <span style={{ color: 'var(--cyber-text-dim)' }}>个网络</span>
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="首次出现时间">
            <Space size={4}>
              <FieldTimeOutlined style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }} />
              <span style={{ fontFamily: 'var(--cyber-mono)' }}>
                {device.first_seen ? dayjs(device.first_seen).format('YYYY-MM-DD HH:mm:ss') : '-'}
              </span>
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="最近活动时间">
            <Space size={4}>
              <FieldTimeOutlined style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }} />
              <span style={{ fontFamily: 'var(--cyber-mono)' }}>
                {device.last_seen ? dayjs(device.last_seen).format('YYYY-MM-DD HH:mm:ss') : '-'}
              </span>
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="持续活动时长">
            <Space size={4}>
              <ClockCircleOutlined style={{ color: 'var(--cyber-primary)', fontSize: 12 }} />
              <span style={{ fontFamily: 'var(--cyber-mono)', color: 'var(--cyber-primary)', fontWeight: 500 }}>
                {formatDuration(device.duration_seconds)}
              </span>
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="记录创建时间">
            <span style={{ fontFamily: 'var(--cyber-mono)', color: 'var(--cyber-text-dim)' }}>
              {device.create_time ? dayjs(device.create_time).format('YYYY-MM-DD HH:mm:ss') : '-'}
            </span>
          </Descriptions.Item>
        </Descriptions>
      </Card>

      {/* Activity timeline */}
      <Card
        title={<span style={{ fontSize: 13, fontWeight: 600 }}>活动时间线</span>}
        style={{ marginBottom: 16 }}
        styles={{ body: { padding: '16px 20px' } }}
      >
        <Timeline items={timelineItems} />
      </Card>

      {/* WiFi connections detail */}
      <Card
        title={<Space size={6}><WifiOutlined style={{ color: '#722ed1' }} /><span style={{ fontSize: 13, fontWeight: 600 }}>WiFi 连接记录</span></Space>}
        styles={{ body: { padding: '16px 20px' } }}
      >
        {device.connected_wifis.length === 0 ? (
          <Empty description="未关联任何 WiFi" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {device.connected_wifis.map((wifi, i) => (
              <div key={i} style={{
                display: 'flex', alignItems: 'center', gap: 12,
                padding: '10px 14px', borderRadius: 8,
                background: 'var(--cyber-surface-alt)',
                border: '1px solid var(--cyber-border)',
              }}>
                <div style={{
                  width: 32, height: 32, borderRadius: 8,
                  background: 'rgba(114,46,209,0.08)',
                  border: '1px solid rgba(114,46,209,0.2)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <WifiOutlined style={{ fontSize: 14, color: '#722ed1' }} />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 500, fontSize: 13, fontFamily: 'var(--cyber-mono)' }}>
                      {wifi.ssid || '未知网络'}
                    </span>
                  </div>
                  <div style={{ color: 'var(--cyber-text-dim)', fontSize: 11, display: 'flex', gap: 16, marginTop: 2 }}>
                    <span>连接于: <span style={{ fontFamily: 'var(--cyber-mono)' }}>{wifi.connected_at ? dayjs(wifi.connected_at).format('YYYY-MM-DD HH:mm') : '未知'}</span></span>
                    {wifi.last_active && (
                      <span>AP活跃: <span style={{ fontFamily: 'var(--cyber-mono)' }}>{formatRelativeTime(wifi.last_active)}</span></span>
                    )}
                  </div>
                </div>
                <Tag color="#722ed1" style={{ fontSize: 11 }}>ID: {wifi.wifi_id}</Tag>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}