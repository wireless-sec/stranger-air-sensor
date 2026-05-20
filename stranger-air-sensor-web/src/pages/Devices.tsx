import { Table, Tag, Input, Space, Segmented, Card, Row, Col, Statistic } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { RightOutlined, LaptopOutlined, SearchOutlined, CheckCircleOutlined, StopOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import type { Device } from '../types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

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

  const now = dayjs();
  const onlineDevices = useMemo(() => devices.filter(d => d.update_time && dayjs(d.update_time).isAfter(now.subtract(1, 'hour'))), [devices]);
  const offlineDevices = useMemo(() => devices.filter(d => !d.update_time || !dayjs(d.update_time).isAfter(now.subtract(1, 'hour'))), [devices]);

  const filtered = useMemo(() => {
    let list = devices;
    if (filter === 'online') list = onlineDevices;
    if (filter === 'offline') list = offlineDevices;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(d => d.mac_address.toLowerCase().includes(q));
    }
    return list;
  }, [devices, filter, search, onlineDevices, offlineDevices]);

  const columns: ColumnsType<Device> = [
    {
      title: 'MAC 地址',
      dataIndex: 'mac_address',
      key: 'mac_address',
      width: 180,
      render: (mac: string) => (
        <Tag style={{ fontFamily: 'var(--cyber-mono)', fontSize: 12, background: 'rgba(22,119,255,0.06)', borderColor: 'rgba(22,119,255,0.2)', color: '#1677ff' }}>
          {mac}
        </Tag>
      ),
    },
    {
      title: '状态',
      key: 'status',
      width: 80,
      render: (_, record) => {
        const isOnline = record.update_time && dayjs(record.update_time).isAfter(now.subtract(1, 'hour'));
        return (
          <Tag color={isOnline ? 'green' : 'default'} style={{ fontSize: 11 }}>
            {isOnline ? '在线' : '离线'}
          </Tag>
        );
      },
    },
    {
      title: '首次发现',
      dataIndex: 'create_time',
      key: 'create_time',
      width: 160,
      sorter: (a, b) => (a.create_time || '').localeCompare(b.create_time || ''),
      render: (t: string | null) => (
        <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>
          {t ? dayjs(t).format('YYYY-MM-DD HH:mm') : '-'}
        </span>
      ),
    },
    {
      title: '最近活动',
      dataIndex: 'update_time',
      key: 'update_time',
      width: 140,
      defaultSortOrder: 'descend',
      sorter: (a, b) => (a.update_time || '').localeCompare(b.update_time || ''),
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
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="总设备"
              value={devices.length}
              prefix={<LaptopOutlined />}
              valueStyle={{ color: 'var(--cyber-primary)', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="在线"
              value={onlineDevices.length}
              prefix={<CheckCircleOutlined />}
              valueStyle={{ color: '#52c41a', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="离线"
              value={offlineDevices.length}
              prefix={<StopOutlined />}
              valueStyle={{ color: '#ff4d4f', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
      </Row>

      <div style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Input
          prefix={<SearchOutlined />}
          placeholder="搜索 MAC 地址..."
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
