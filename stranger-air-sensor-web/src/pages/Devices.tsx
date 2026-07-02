import { Table, Tag, Input, Segmented, Card, Row, Col, Statistic, Button, Tooltip, message, Space, Collapse } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  RightOutlined, LaptopOutlined, SearchOutlined, CheckCircleOutlined,
  WifiOutlined, TeamOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { api } from '../api/client';
import type { Device, DeviceCluster } from '../types';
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

type FilterMode = 'all' | 'online' | 'offline' | 'strangers' | 'known' | 'random_mac';

export default function DevicesPage() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [clusters, setClusters] = useState<DeviceCluster[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [markingAll, setMarkingAll] = useState(false);
  const navigate = useNavigate();

  const fetchDevices = useCallback(() => {
    api.devices(500).then(setDevices).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const fetchClusters = useCallback(() => {
    api.clusters().then(setClusters).catch(() => {});
  }, []);

  useEffect(() => {
    fetchDevices();
    fetchClusters();
    const timer = setInterval(fetchDevices, 15000);
    return () => clearInterval(timer);
  }, [fetchDevices, fetchClusters]);

  const handleMarkClusterKnown = useCallback(async (id: number) => {
    try {
      await api.markClusterKnown(id);
      message.success('聚类已标记为已知，成员 MAC 已传播');
      fetchDevices();
      fetchClusters();
    } catch {
      message.error('标记失败');
    }
  }, [fetchDevices, fetchClusters]);

  const onlineDevices = useMemo(() => devices.filter(d => d.is_online), [devices]);
  const offlineDevices = useMemo(() => devices.filter(d => !d.is_online), [devices]);
  const knownDevices = useMemo(() => devices.filter(d => d.is_known), [devices]);
  const strangerDevices = useMemo(() => devices.filter(d => !d.is_known), [devices]);
  const randomMacDevices = useMemo(() => devices.filter(d => d.is_random_mac), [devices]);

  const filtered = useMemo(() => {
    let list = devices;
    if (filter === 'online') list = onlineDevices;
    if (filter === 'offline') list = offlineDevices;
    if (filter === 'strangers') list = strangerDevices;
    if (filter === 'known') list = knownDevices;
    if (filter === 'random_mac') list = randomMacDevices;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(d => d.mac_address.toLowerCase().includes(q) || (d.oui_prefix && d.oui_prefix.toLowerCase().includes(q)));
    }
    return list;
  }, [devices, filter, search, onlineDevices, offlineDevices, knownDevices, strangerDevices, randomMacDevices]);

  const handleMarkKnown = useCallback(async (id: number) => {
    try {
      await api.markKnown(id);
      message.success('已标记为已知设备');
      fetchDevices();
    } catch {
      message.error('标记失败');
    }
  }, [fetchDevices]);

  const handleMarkAllKnown = useCallback(async () => {
    setMarkingAll(true);
    try {
      const result = await api.markAllKnown();
      message.success(`已将 ${result.updated} 台设备标记为已知`);
      fetchDevices();
    } catch {
      message.error('标记失败');
    } finally {
      setMarkingAll(false);
    }
  }, [fetchDevices]);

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
      title: '身份',
      key: 'identity',
      width: 90,
      render: (_, record) => (
        <Space size={4}>
          {record.is_known ? (
            <Tag color="green" style={{ fontSize: 11 }}>
              <SafetyCertificateOutlined style={{ marginRight: 2 }} />
              已知
            </Tag>
          ) : (
            <Tag color="orange" style={{ fontSize: 11 }}>
              <TeamOutlined style={{ marginRight: 2 }} />
              陌生人
            </Tag>
          )}
          {record.is_random_mac ? (
            <Tooltip title="随机MAC地址（隐私保护）">
              <Tag color="purple" style={{ fontSize: 10 }}>🎲</Tag>
            </Tooltip>
          ) : (
            <Tooltip title="真实MAC地址">
              <Tag color="blue" style={{ fontSize: 10 }}>📱</Tag>
            </Tooltip>
          )}
        </Space>
      ),
    },
    {
      title: '聚类',
      key: 'cluster',
      width: 100,
      render: (_, record) => {
        if (!record.is_random_mac) return <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>-</span>;
        if (record.cluster_id) {
          return (
            <Tag color="geekblue" style={{ fontSize: 11 }}>
              🔗 #{record.cluster_id}
            </Tag>
          );
        }
        return <Tag color="default" style={{ fontSize: 11 }}>未聚类</Tag>;
      },
    },
    {
      title: 'OUI / 厂商',
      dataIndex: 'oui_prefix',
      key: 'oui_prefix',
      width: 120,
      render: (oui: string | null, record) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span style={{ fontSize: 12, color: 'var(--cyber-text-dim)', fontFamily: 'var(--cyber-mono)' }}>
            {oui || '-'}
          </span>
          {record.vendor && (
            <Tag color="geekblue" style={{ fontSize: 10, margin: 0 }}>{record.vendor}</Tag>
          )}
        </div>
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
      width: 100,
      render: (_, record) => (
        <Space size={4}>
          {!record.is_known && (
            <Tooltip title="标记为已知">
              <Button
                type="link"
                size="small"
                icon={<SafetyCertificateOutlined />}
                onClick={(e) => { e.stopPropagation(); handleMarkKnown(record.id); }}
                style={{ fontSize: 12, color: '#52c41a' }}
              />
            </Tooltip>
          )}
          <RightOutlined style={{ color: 'var(--cyber-text-dim)', fontSize: 11 }} />
        </Space>
      ),
    },
  ];

  return (
    <div style={{ padding: '24px 28px' }}>
      <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
        <LaptopOutlined style={{ color: 'var(--cyber-primary)', fontSize: 22 }} />
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--cyber-text)' }}>
            设备列表
          </h2>
          <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            系统中发现的所有无线设备
          </span>
        </div>
        <Button
          icon={<SafetyCertificateOutlined />}
          onClick={handleMarkAllKnown}
          loading={markingAll}
          style={{ borderColor: '#52c41a', color: '#52c41a' }}
        >
          全部标记为已知
        </Button>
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
              title="已知设备"
              value={knownDevices.length}
              prefix={<SafetyCertificateOutlined />}
              valueStyle={{ color: '#1677ff', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="陌生人"
              value={strangerDevices.length}
              prefix={<TeamOutlined />}
              valueStyle={{ color: strangerDevices.length > 0 ? '#fa8c16' : '#52c41a', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
      </Row>

      {clusters.length > 0 && (
        <Collapse
          size="small"
          style={{ marginBottom: 16 }}
          items={[{
            key: 'clusters',
            label: <span style={{ fontSize: 12, letterSpacing: 0.5 }}>虚拟设备聚类 / VIRTUAL DEVICE CLUSTERS（{clusters.length}）</span>,
            children: (
              <Table<DeviceCluster>
                rowKey="id"
                dataSource={clusters}
                pagination={false}
                size="small"
                columns={[
                  { title: '标签', dataIndex: 'label', ellipsis: true },
                  {
                    title: '置信度', dataIndex: 'confidence', width: 100,
                    render: (v: number) => (
                      <Tag color={v >= 0.8 ? 'green' : v >= 0.6 ? 'blue' : 'orange'} style={{ fontSize: 10 }}>
                        {(v * 100).toFixed(0)}%
                      </Tag>
                    ),
                  },
                  {
                    title: '轮换', dataIndex: 'rotation_count', width: 70,
                    render: (v: number) => <Tag style={{ fontSize: 10 }}>{v} 次</Tag>,
                  },
                  {
                    title: '厂商', dataIndex: 'vendor_guess', width: 110,
                    render: (v: string | null) => v ? <Tag color="purple" style={{ fontSize: 10 }}>{v}</Tag> : '-',
                  },
                  {
                    title: 'IE 指纹', dataIndex: 'ie_fingerprint', width: 130,
                    render: (v: string | null) => v
                      ? <span style={{ fontFamily: 'var(--cyber-mono)', fontSize: 10 }}>{v}</span>
                      : <span style={{ color: 'var(--cyber-text-dim)' }}>-</span>,
                  },
                  { title: '成员', dataIndex: 'member_count', width: 60 },
                  {
                    title: '', key: 'action', width: 110,
                    render: (_, c) => !c.is_known ? (
                      <Button size="small" type="link" style={{ fontSize: 11, color: '#52c41a' }}
                        onClick={() => handleMarkClusterKnown(c.id)}>
                        标记已知
                      </Button>
                    ) : <Tag color="green" style={{ fontSize: 10 }}>已知</Tag>,
                  },
                ]}
              />
            ),
          }]}
        />
      )}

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
            { label: `已知 (${knownDevices.length})`, value: 'known' },
            { label: `陌生人 (${strangerDevices.length})`, value: 'strangers' },
            { label: `随机MAC (${randomMacDevices.length})`, value: 'random_mac' },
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
