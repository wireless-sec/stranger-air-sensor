import { Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Association } from '../types';
import dayjs from 'dayjs';

const columns: ColumnsType<Association> = [
  {
    title: '设备 MAC',
    dataIndex: 'device_mac',
    key: 'device_mac',
    width: 160,
    render: (mac: string | null) => (
      <Tag style={{ fontFamily: 'var(--cyber-mono)', fontSize: 11, background: 'rgba(108,180,238,0.1)', borderColor: 'rgba(108,180,238,0.3)', color: 'var(--cyber-primary)' }}>
        {mac || '-'}
      </Tag>
    ),
  },
  {
    title: 'WiFi SSID',
    dataIndex: 'wifi_ssid',
    key: 'wifi_ssid',
    render: (ssid: string | null) => (
      <Tag style={{ fontFamily: 'var(--cyber-mono)', fontSize: 11, background: 'rgba(155,122,247,0.1)', borderColor: 'rgba(155,122,247,0.3)', color: 'var(--cyber-accent)' }}>
        {ssid || '-'}
      </Tag>
    ),
  },
  {
    title: '关联时间',
    dataIndex: 'create_time',
    key: 'create_time',
    width: 120,
    render: (t: string | null) => (
      <span style={{ color: 'var(--cyber-text-dim)', fontSize: 11, fontFamily: 'var(--cyber-mono)' }}>
        {t ? dayjs(t).format('MM-DD HH:mm') : '-'}
      </span>
    ),
  },
];

export default function AssociationTable() {
  const [data, setData] = useState<Association[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.associations().then(setData).catch(() => {}).finally(() => setLoading(false));
    const timer = setInterval(() => api.associations().then(setData).catch(() => {}), 15000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Table
      dataSource={data}
      columns={columns}
      rowKey="id"
      loading={loading}
      pagination={{ pageSize: 8, size: 'small', showSizeChanger: false }}
      size="small"
    />
  );
}
