import { useEffect, useState } from 'react';
import { Timeline, Card, Tag, Space, Badge, Segmented, Empty, Spin } from 'antd';
import {
  LoginOutlined,
  LogoutOutlined,
  ClockCircleOutlined,
  WifiOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';
import { api } from '../api/client';
import type { TimelineEvent } from '../types';

dayjs.extend(duration);
dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

type FilterMode = 'all' | 'online' | 'offline';

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}分${Math.round(seconds % 60)}秒`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}时${m}分`;
}

export default function TimelineView() {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterMode>('all');

  const fetchData = async () => {
    try {
      const data = await api.timeline(200);
      setEvents(data);
    } catch {
      // silently ignore fetch errors
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 15000);
    return () => clearInterval(interval);
  }, []);

  const filtered = events.filter((e) => {
    if (filter === 'online') return e.is_online;
    if (filter === 'offline') return !e.is_online;
    return true;
  });

  const onlineCount = events.filter((e) => e.is_online).length;
  const offlineCount = events.length - onlineCount;

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  return (
    <div>
      <Card
        size="small"
        style={{ marginBottom: 16, background: 'var(--cyber-surface)', border: '1px solid var(--cyber-border)' }}
      >
        <Space size="large" wrap>
          <Space>
            <Badge color="#00e676" />
            <span style={{ color: 'var(--cyber-text-dim)', fontSize: 13 }}>在线 {onlineCount}</span>
          </Space>
          <Space>
            <Badge color="#ff2d78" />
            <span style={{ color: 'var(--cyber-text-dim)', fontSize: 13 }}>离线 {offlineCount}</span>
          </Space>
          <Space>
            <ClockCircleOutlined style={{ color: 'var(--cyber-primary)' }} />
            <span style={{ color: 'var(--cyber-text-dim)', fontSize: 13 }}>总计 {events.length}</span>
          </Space>
        </Space>
      </Card>

      <Segmented
        value={filter}
        onChange={(v) => setFilter(v as FilterMode)}
        options={[
          { label: '全部', value: 'all' },
          { label: `在线 (${onlineCount})`, value: 'online' },
          { label: `离线 (${offlineCount})`, value: 'offline' },
        ]}
        style={{ marginBottom: 20, background: 'var(--cyber-surface)' }}
      />

      {filtered.length === 0 ? (
        <Empty
          description="暂无时间线数据"
          style={{ marginTop: 60 }}
        />
      ) : (
        <Timeline
          mode="left"
          items={filtered.map((event) => ({
            color: event.is_online ? '#00e676' : '#ff2d78',
            dot: event.is_online ? (
              <LoginOutlined style={{ fontSize: 16, color: '#00e676' }} />
            ) : (
              <LogoutOutlined style={{ fontSize: 16, color: '#ff2d78' }} />
            ),
            children: (
              <Card
                size="small"
                style={{
                  background: 'var(--cyber-surface)',
                  border: `1px solid ${event.is_online ? 'rgba(0,230,118,0.2)' : 'rgba(255,45,120,0.2)'}`,
                  borderRadius: 8,
                  marginBottom: 4,
                }}
                styles={{ body: { padding: '12px 16px' } }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <Space size="middle" wrap>
                    <Tag
                      color={event.is_online ? '#00e676' : '#ff2d78'}
                      style={{ fontFamily: 'var(--cyber-mono)', fontSize: 12, margin: 0 }}
                    >
                      {event.device_mac}
                    </Tag>
                    <Badge
                      status={event.is_online ? 'success' : 'error'}
                      text={
                        <span style={{ color: event.is_online ? '#00e676' : '#ff2d78', fontSize: 12 }}>
                          {event.is_online ? '在线' : '离线'}
                        </span>
                      }
                    />
                  </Space>
                  <span style={{ color: 'var(--cyber-primary)', fontFamily: 'var(--cyber-mono)', fontSize: 12 }}>
                    {formatDuration(event.duration_seconds)}
                  </span>
                </div>
                <div style={{ marginTop: 8, display: 'flex', gap: 24, flexWrap: 'wrap', fontSize: 12, color: 'var(--cyber-text-dim)' }}>
                  <span>
                    到达 {event.first_seen ? dayjs(event.first_seen).format('MM-DD HH:mm:ss') : '--'}
                  </span>
                  <span>
                    最后活动 {event.last_seen ? dayjs(event.last_seen).fromNow() : '--'}
                  </span>
                </div>
                {event.connected_wifis.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <Space size={4} wrap>
                      <WifiOutlined style={{ color: 'var(--cyber-accent)', fontSize: 11 }} />
                      {event.connected_wifis.map((ssid) => (
                        <Tag
                          key={ssid}
                          color="#7c4dff"
                          style={{ fontSize: 11, margin: 0 }}
                        >
                          {ssid}
                        </Tag>
                      ))}
                    </Space>
                  </div>
                )}
              </Card>
            ),
          }))}
        />
      )}
    </div>
  );
}
