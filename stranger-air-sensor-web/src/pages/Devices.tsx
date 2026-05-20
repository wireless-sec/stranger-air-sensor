import { Table, Tag, Input, Segmented, Card, Row, Col, Statistic } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { RightOutlined, LaptopOutlined, SearchOutlined, CheckCircleOutlined, StopOutlined, WifiOutlined, ClockCircleOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import type { Device } from '../types';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(duration);
dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}分`;
  const h = Math.floor(seconds / 3600);
  if (h >= 24) {
    const d = Math.floor(h / 24);
    return `${d}天`;
  }
  return `${h}时`;
}

type FilterMode = 'all' | 'online' | 'offline';

export default function DevicesPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const navigate = useNavigate();

  useEffect(() => {
    api.devices(500).then(setDevices).catch(() => {}).finally(() => setLoading(false));
    const timer = setInterval(() => api.devices(500).then(setDevices).catch(() => {}), 15000);
    return () => clearInterval(timer);
  }, []);

  const onlineDevices = useMemo(() => devices.filter(d => d.is_online), [devices]);
  const offlineDevices = useMemo(() => devices.filter(d => !d.is_online), [devices]);

  const filtered = useMemo(() => {
    let list = devices;
    if (filter === 'online') list = onlineDevices;
    if (filter === 'offline') list = offlineDevices;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(d => d.mac_address.toLowerCase().includes(q) || (d.oui_prefix && d.oui_prefix.toLowerCase().includes(q)));
    }
    return list;
  }, [devices, filter, search, onlineDevices, offlineDevices]);

  const totalWifiCount = useMemo(() => devices.reduce((sum, d) => sum + d.wifi_count, 0), [devices]);

  const columns: ColumnsType<Device> = [
    {
      title: 'MAC 地址',
      dataIndex: 'mac_address',
      key: 'mac_address',
      width: 170,
      render: (mac: string) => (
        <Tag style={{ fontFamily: 'var(--cyber-mono)', fontSize: 12, background: 'rgba(22,119,255,0.06)', borderColor: 'rgba(22,119,255,0.2)', color: '#1677ff' }}>
          {mac}
        </Tag>
      ),
    },
    {
      title: 'OUI',
      dataIndex: 'oui_prefix',
      key: 'oui_prefix',
      width: 100,
      render: (oui: string | null) => (
        <span style={{ fontSize: 12, color: 'var(--cyber-text-dim)', fontFamily: 'var(--cyber-mono)' }}>
          {oui || '-'}
        </span>
      ),
    },
    {
      title: '状态',
      key: 'is_online',
      width: 70,
      filters: [
        { text: '在线', value: true },
        { text: '离线', value: false },
      ],
      onFilter: (value, record) => record.is_online === value,
      render: (_, record) => (
        <Tag color={record.is_online ? 'green' : 'default'} style={{ fontSize: 11 }}>
          {record.is_online ? '在线' : '离线'}
        </Tag>
      ),
    },
    {
      title: '关联WiFi',
      dataIndex: 'wifi_count',
      key: 'wifi_count',
      width: 80,
      sorter: (a, b) => a.wifi_count - b.wifi_count,
      render: (count: number) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)', color: count > 0 ? '#722ed1' : 'var(--cyber-text-dim)' }}>
          <WifiOutlined style={{ marginRight: 4, fontSize: 11 }} />
          {count}
        </span>
      ),
    },
    {
      title: '在线时长',
      dataIndex: 'duration_seconds',
      key: 'duration_seconds',
      width: 90,
      sorter: (a, b) => a.duration_seconds - b.duration_seconds,
      render: (sec: number) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)', color: 'var(--cyber-primary)' }}>
          {formatDuration(sec)}
        </span>
      ),
    },
    {
      title: '首次出现',
      dataIndex: 'first_seen',
      key: 'first_seen',
      width: 140,
      sorter: (a, b) => (a.first_seen || '').localeCompare(b.first_seen || ''),
      render: (t: string | null) => (
        <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>
          {t ? dayjs(t).format('MM-DD HH:mm') : '-'}
        </span>
      ),
    },
    {
      title: '最近活动',
      dataIndex: 'last_seen',
      key: 'last_seen',
      width: 120,
      defaultSortOrder: 'descend',
      sorter: (a, b) => (a.last_seen || '').localeCompare(b.last_seen || ''),
      render: (t: string | null) => (
        <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>
          {t ? dayjs(t).fromNow() : '-'}
        </span>
      ),
    },
    {
      title: '',
      key: 'action',
      width: 48,
      render: () => (
        <RightOutlined style={{ color: 'var(--cyber-text-dim)', fontSize: 11 }} />
      ),
    },
  ];

  return (
    <div style={{ padding: '24px 28px' }}>
      <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
        <LaptopOutlined style={{ color: 'var(--cyber-primary)', fontSize: 22 }} />
        <div>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--cyber-text)' }}>
            设备列表
          </h2>
          <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            系统中发现的所有无线设备
          </span>
        </div>
      </div>

      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={6}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="总设备"
              value={devices.length}
              prefix={<LaptopOutlined />}
              valueStyle={{ color: 'var(--cyber-primary)', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="在线"
              value={onlineDevices.length}
              prefix={<CheckCircleOutlined />}
              valueStyle={{ color: '#52c41a', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="离线"
              value={offlineDevices.length}
              prefix={<StopOutlined />}
              valueStyle={{ color: '#ff4d4f', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="WiFi关联总数"
              value={totalWifiCount}
              prefix={<WifiOutlined />}
              valueStyle={{ color: '#722ed1', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
      </Row>

      <div style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Input
          prefix={<SearchOutlined />}
          placeholder="搜索 MAC 地址或 OUI..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          allowClear
          style={{ width: 260 }}
        />
        <Segmented
          value={filter}
          onChange={(v) => setFilter(v as FilterMode)}
          options={[
            { label: '全部', value: 'all' },
            { label: `在线 (${onlineDevices.length})`, value: 'online' },
            { label: `离线 (${offlineDevices.length})`, value: 'offline' },
          ]}
        />
      </div>

      <Table
        dataSource={filtered}
        columns={columns}
        rowKey="id"
        loading={loading}
        pagination={{ pageSize: 15, size: 'small', showTotal: (total) => `共 ${total} 台设备` }}
        size="small"
        onRow={(record) => ({
          onClick: () => navigate(`/devices/${record.id}`),
          style: { cursor: 'pointer' },
        })}
      />
    </div>
  );
}