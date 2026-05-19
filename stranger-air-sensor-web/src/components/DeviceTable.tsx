import { Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Device } from '../types';
import dayjs from 'dayjs';

const columns: ColumnsType<Device> = [
  {
    title: 'MAC 地址',
    dataIndex: 'mac_address',
    key: 'mac_address',
    render: (mac: string) => <Tag color="cyan" style={{ fontFamily: 'monospace' }}>{mac}</Tag>,
  },
  {
    title: '首次发现',
    dataIndex: 'create_time',
    key: 'create_time',
    render: (t: string | null) => t ? dayjs(t).format('MM-DD HH:mm:ss') : '-',
  },
  {
    title: '最近活动',
    dataIndex: 'update_time',
    key: 'update_time',
    render: (t: string | null) => t ? dayjs(t).format('MM-DD HH:mm:ss') : '-',
  },
];

export default function DeviceTable() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.devices().then(setDevices).catch(() => {}).finally(() => setLoading(false));
    const timer = setInterval(() => api.devices().then(setDevices).catch(() => {}), 15000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Table
      dataSource={devices}
      columns={columns}
      rowKey="id"
      loading={loading}
      pagination={{ pageSize: 10, size: 'small' }}
      size="small"
    />
  );
}
