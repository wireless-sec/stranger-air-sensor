import { useEffect, useState } from 'react';
import { Tag, Space, Segmented, Empty, Spin } from 'antd';
import {
  LoginOutlined,
  LogoutOutlined,
  ClockCircleOutlined,
  WifiOutlined,
  ThunderboltOutlined,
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
      // silently ignore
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
      {/* Stats bar */}
      <div className="tl-stats-bar">
        <div className="tl-stat">
          <span className="tl-stat-dot" style={{ background: '#00e676', boxShadow: '0 0 8px rgba(0,230,118,0.6)' }} />
          <span className="tl-stat-label">在线</span>
          <span className="tl-stat-value" style={{ color: '#00e676' }}>{onlineCount}</span>
        </div>
        <div className="tl-stat">
          <span className="tl-stat-dot" style={{ background: '#ff2d78', boxShadow: '0 0 8px rgba(255,45,120,0.6)' }} />
          <span className="tl-stat-label">离线</span>
          <span className="tl-stat-value" style={{ color: '#ff2d78' }}>{offlineCount}</span>
        </div>
        <div className="tl-stat">
          <ClockCircleOutlined style={{ color: 'var(--cyber-primary)', fontSize: 10, marginRight: 4 }} />
          <span className="tl-stat-label">总计</span>
          <span className="tl-stat-value" style={{ color: 'var(--cyber-primary)' }}>{events.length}</span>
        </div>
      </div>

      {/* Filter */}
      <Segmented
        value={filter}
        onChange={(v) => setFilter(v as FilterMode)}
        options={[
          { label: '全部', value: 'all' },
          { label: `在线 (${onlineCount})`, value: 'online' },
          { label: `离线 (${offlineCount})`, value: 'offline' },
        ]}
        style={{ marginBottom: 24, background: 'var(--cyber-surface)' }}
      />

      {/* Timeline */}
      {filtered.length === 0 ? (
        <Empty description="暂无时间线数据" style={{ marginTop: 60 }} />
      ) : (
        <div className="tl-track">
          {filtered.map((event, i) => (
            <div
              key={event.device_mac}
              className="tl-item fade-in-up"
              style={{ animationDelay: `${i * 40}ms` }}
            >
              {/* Left: time column */}
              <div className="tl-time">
                <span className="tl-time-primary">
                  {event.first_seen ? dayjs(event.first_seen).format('HH:mm:ss') : '--:--:--'}
                </span>
                <span className="tl-time-secondary">
                  {event.first_seen ? dayjs(event.first_seen).format('MM-DD') : '--'}
                </span>
              </div>

              {/* Center: node + line */}
              <div className="tl-node-col">
                <div className={`tl-node ${event.is_online ? 'tl-node-online' : 'tl-node-offline'}`}>
                  {event.is_online ? <LoginOutlined /> : <LogoutOutlined />}
                </div>
                {i < filtered.length - 1 && <div className="tl-line" />}
              </div>

              {/* Right: card */}
              <div className={`tl-card ${event.is_online ? 'tl-card-online' : 'tl-card-offline'}`}>
                {/* Row 1: MAC + status + duration */}
                <div className="tl-card-row">
                  <Space size={8}>
                    <Tag
                      color={event.is_online ? '#00e676' : '#ff2d78'}
                      style={{ fontFamily: 'var(--cyber-mono)', fontSize: 12, margin: 0 }}
                    >
                      {event.device_mac}
                    </Tag>
                    <span
                      className="tl-status-badge"
                      style={{ color: event.is_online ? '#00e676' : '#ff2d78' }}
                    >
                      <span
                        className="tl-status-dot"
                        style={{
                          background: event.is_online ? '#00e676' : '#ff2d78',
                          boxShadow: event.is_online
                            ? '0 0 6px rgba(0,230,118,0.8)'
                            : '0 0 6px rgba(255,45,120,0.8)',
                        }}
                      />
                      {event.is_online ? '在线' : '离线'}
                    </span>
                  </Space>
                  <span className="tl-duration">
                    <ThunderboltOutlined style={{ marginRight: 4 }} />
                    {formatDuration(event.duration_seconds)}
                  </span>
                </div>

                {/* Row 2: timestamps */}
                <div className="tl-card-row tl-card-meta">
                  <span>到达 {event.first_seen ? dayjs(event.first_seen).format('MM-DD HH:mm:ss') : '--'}</span>
                  <span>最后活动 {event.last_seen ? dayjs(event.last_seen).fromNow() : '--'}</span>
                </div>

                {/* Row 3: connected wifis */}
                {event.connected_wifis.length > 0 && (
                  <div className="tl-wifi-row">
                    <WifiOutlined style={{ color: 'var(--cyber-accent)', fontSize: 11 }} />
                    {event.connected_wifis.map((ssid) => (
                      <Tag key={ssid} color="#7c4dff" style={{ fontSize: 11, margin: 0 }}>
                        {ssid}
                      </Tag>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
