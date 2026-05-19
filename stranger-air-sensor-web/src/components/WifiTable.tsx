import { Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Wifi } from '../types';
import dayjs from 'dayjs';

const columns: ColumnsType<Wifi> = [
  {
    title: 'SSID',
    dataIndex: 'ssid',
    key: 'ssid',
    render: (ssid: string) => <Tag color="purple">{ssid}</Tag>,
  },
  {
    title: '最近活跃',
    dataIndex: 'last_active_time',
    key: 'last_active_time',
    render: (t: string | null) => t ? dayjs(t).format('MM-DD HH:mm:ss') : '-',
  },
];

export default function WifiTable() {
  const [wifis, setWifis] = useState<Wifi[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.wifis().then(setWifis).catch(() => {}).finally(() => setLoading(false));
    const timer = setInterval(() => api.wifis().then(setWifis).catch(() => {}), 15000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Table
      dataSource={wifis}
      columns={columns}
      rowKey="id"
      loading={loading}
      pagination={{ pageSize: 10, size: 'small' }}
      size="small"
    />
  );
}
