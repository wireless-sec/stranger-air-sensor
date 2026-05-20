import { Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Wifi } from '../types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

const columns: ColumnsType<Wifi> = [
  {
    title: 'SSID',
    dataIndex: 'ssid',
    key: 'ssid',
    render: (ssid: string) => (
      <Tag style={{ fontFamily: 'var(--cyber-mono)', fontSize: 11, background: 'rgba(155,122,247,0.1)', borderColor: 'rgba(155,122,247,0.3)', color: 'var(--cyber-accent)' }}>
        {ssid}
      </Tag>
    ),
  },
  {
    title: '最近活跃',
    dataIndex: 'last_active_time',
    key: 'last_active_time',
    width: 140,
    render: (t: string | null) => (
      <span style={{ color: 'var(--cyber-text-dim)', fontSize: 11, fontFamily: 'var(--cyber-mono)' }}>
        {t ? dayjs(t).fromNow() : '-'}
      </span>
    ),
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
      pagination={{ pageSize: 8, size: 'small', showSizeChanger: false }}
      size="small"
    />
  );
}
