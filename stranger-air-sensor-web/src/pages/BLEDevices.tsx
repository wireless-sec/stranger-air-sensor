import { useEffect, useMemo, useState } from 'react';
import { Table, Tag, Button, Space, Segmented, notification, Typography } from 'antd';
import { ApiOutlined, CheckCircleOutlined, UserOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import type { BLEDevice } from '../types';

const { Text } = Typography;

type FilterMode = 'all' | 'strangers' | 'known' | 'random_mac';

export default function BLEDevices() {
  const [devices, setDevices] = useState<BLEDevice[]>([]);
  const [filter, setFilter] = useState<FilterMode>('all');
  const [loading, setLoading] = useState(true);

  const loadDevices = async () => {
    try {
      const data = await api.bleDevices(200, filter);
      setDevices(data);
    } catch (e) {
      console.error('Failed to load BLE devices:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setLoading(true);
    loadDevices();
    const interval = setInterval(loadDevices, 10000);
    return () => clearInterval(interval);
  }, [filter]);

  const strangers = useMemo(() => devices.filter(d => !d.is_known), [devices]);
  const known = useMemo(() => devices.filter(d => d.is_known), [devices]);
  const randomMac = useMemo(() => devices.filter(d => d.is_random_mac), [devices]);

  const filtered = useMemo(() => {
    let list = devices;
    if (filter === 'strangers') list = strangers;
    if (filter === 'known') list = known;
    if (filter === 'random_mac') list = randomMac;
    return list;
  }, [devices, filter, strangers, known, randomMac]);

  const handleMarkKnown = async (id: number) => {
    try {
      await api.markBLEKnown(id);
      notification.success({ message: '已标记为已知设备' });
      loadDevices();
    } catch (e) {
      notification.error({ message: '操作失败' });
    }
  };

  const handleMarkAllKnown = async () => {
    try {
      const result = await api.markAllBLEKnown();
      notification.success({ message: `已将 ${result.updated} 个 BLE 设备标记为已知` });
      loadDevices();
    } catch (e) {
      notification.error({ message: '操作失败' });
    }
  };

  const columns = [
    {
      title: 'MAC 地址',
      dataIndex: 'mac_address',
      key: 'mac_address',
      render: (mac: string) => (
        <Text code style={{ color: 'var(--cyber-primary)', fontFamily: 'var(--cyber-mono)', fontSize: 12 }}>{mac}</Text>
      ),
    },
    {
      title: '名称',
      dataIndex: 'name',
      key: 'name',
      render: (name: string | null) => name ? <Text style={{ color: 'var(--cyber-text)' }}>{name}</Text> : <Text type="secondary">未知</Text>,
    },
    {
      title: '类型',
      dataIndex: 'device_type',
      key: 'device_type',
      render: (type: string | null) => type ? <Tag color="blue">{type}</Tag> : <Tag>未知</Tag>,
    },
    {
      title: '信号',
      dataIndex: 'last_signal_strength',
      key: 'signal',
      render: (signal: number | null) => signal ? (
        <Text style={{ color: signal > -50 ? '#52c41a' : signal > -70 ? '#faad14' : '#ff4d4f', fontSize: 12 }}>
          {signal} dBm
        </Text>
      ) : <Text type="secondary">-</Text>,
    },
    {
      title: '身份',
      key: 'identity',
      render: (_: unknown, record: BLEDevice) => (
        <Space>
          {record.is_known ? (
            <Tag icon={<CheckCircleOutlined />} color="success">已知</Tag>
          ) : (
            <Tag icon={<UserOutlined />} color="warning">陌生人</Tag>
          )}
          {record.is_random_mac && <Tag color="purple">随机MAC</Tag>}
        </Space>
      ),
    },
    {
      title: '状态',
      key: 'status',
      render: (_: unknown, record: BLEDevice) => (
        record.is_online ? <Tag color="green">在线</Tag> : <Tag>离线</Tag>
      ),
    },
    {
      title: '操作',
      key: 'action',
      render: (_: unknown, record: BLEDevice) => !record.is_known ? (
        <Button size="small" type="link" onClick={() => handleMarkKnown(record.id)}>标记已知</Button>
      ) : null,
    },
  ];

  return (
    <div style={{ padding: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <Space>
          <ApiOutlined style={{ fontSize: 20, color: 'var(--cyber-primary)' }} />
          <h2 style={{ margin: 0, color: 'var(--cyber-text)' }}>BLE 蓝牙设备</h2>
        </Space>
        <Space>
          <Segmented
            value={filter}
            onChange={(v) => setFilter(v as FilterMode)}
            options={[
              { label: `全部 (${devices.length})`, value: 'all' },
              { label: `陌生人 (${strangers.length})`, value: 'strangers' },
              { label: `已知 (${known.length})`, value: 'known' },
              { label: `随机MAC (${randomMac.length})`, value: 'random_mac' },
            ]}
          />
          <Button onClick={handleMarkAllKnown} size="small">
            全部标为已知
          </Button>
        </Space>
      </div>

      <Table
        dataSource={filtered}
        columns={columns}
        rowKey="id"
        loading={loading}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        size="small"
        style={{ background: 'transparent' }}
      />
    </div>
  );
}
