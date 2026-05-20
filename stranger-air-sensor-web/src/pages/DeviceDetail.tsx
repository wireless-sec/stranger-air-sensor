import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Card, Descriptions, Tag, Space, Button, Spin, Empty, Typography } from 'antd';
import { ArrowLeftOutlined, WifiOutlined, ClockCircleOutlined } from '@ant-design/icons';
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
  return `${h}时${m}分`;
}

export default function DeviceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [device, setDevice] = useState<DeviceDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!id) return;
    const deviceId = parseInt(id, 10);
    api.device(deviceId)
      .then(setDevice)
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [id]);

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

  return (
    <div style={{ padding: 24, maxWidth: 800 }}>
      <Button
        type="text"
        icon={<ArrowLeftOutlined />}
        onClick={() => navigate('/devices')}
        style={{ marginBottom: 16, color: 'var(--cyber-text-dim)' }}
      >
        返回设备列表
      </Button>

      <Card
        title="设备信息"
        style={{ marginBottom: 16 }}
        styles={{ body: { padding: 0 } }}
      >
        <Descriptions
          column={2}
          size="small"
          labelStyle={{ color: 'var(--cyber-text-dim)', fontSize: 12, fontWeight: 500, padding: '12px 16px' }}
          contentStyle={{ fontSize: 13, padding: '12px 16px' }}
        >
          <Descriptions.Item label="MAC 地址">
            <Tag style={{ fontFamily: 'var(--cyber-mono)', fontSize: 12, background: 'rgba(22,119,255,0.06)', borderColor: 'rgba(22,119,255,0.2)', color: '#1677ff' }}>
              {device.mac_address}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label="状态">
            <Tag color={device.is_online ? 'green' : 'red'}>
              {device.is_online ? '在线' : '离线'}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label="首次出现">
            {device.first_seen ? dayjs(device.first_seen).format('YYYY-MM-DD HH:mm:ss') : '-'}
          </Descriptions.Item>
          <Descriptions.Item label="最近活动">
            {device.last_seen ? dayjs(device.last_seen).fromNow() : '-'}
          </Descriptions.Item>
          <Descriptions.Item label="持续时间">
            <Space size={4}>
              <ClockCircleOutlined style={{ color: 'var(--cyber-primary)', fontSize: 12 }} />
              <span style={{ fontFamily: 'var(--cyber-mono)', color: 'var(--cyber-primary)', fontWeight: 500 }}>
                {formatDuration(device.duration_seconds)}
              </span>
            </Space>
          </Descriptions.Item>
          <Descriptions.Item label="首次发现时间">
            {device.create_time ? dayjs(device.create_time).format('YYYY-MM-DD HH:mm:ss') : '-'}
          </Descriptions.Item>
        </Descriptions>
      </Card>

      {device.connected_wifis.length > 0 && (
        <Card
          title={<Space size={6}><WifiOutlined style={{ color: '#722ed1' }} />关联 WiFi</Space>}
          styles={{ body: { padding: '12px 16px' } }}
        >
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            {device.connected_wifis.map((wifi, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Tag color="#722ed1" style={{ fontFamily: 'var(--cyber-mono)', fontSize: 12, margin: 0 }}>
                  {wifi.ssid || '未知'}
                </Tag>
                <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>
                  {wifi.connected_at ? dayjs(wifi.connected_at).format('MM-DD HH:mm') : '-'}
                </span>
              </div>
            ))}
          </Space>
        </Card>
      )}

      {device.connected_wifis.length === 0 && (
        <Card title="关联 WiFi" styles={{ body: { padding: 24 } }}>
          <Empty description="未关联任何 WiFi" image={Empty.PRESENTED_IMAGE_SIMPLE} />
        </Card>
      )}
    </div>
  );
}