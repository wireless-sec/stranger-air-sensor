import { Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RightOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import type { Device } from '../types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

function DeviceTable() {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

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
      title: '首次发现',
      dataIndex: 'create_time',
      key: 'create_time',
      width: 160,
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
      render: (t: string | null) => (
        <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>
          {t ? dayjs(t).fromNow() : '-'}
        </span>
      ),
    },
    {
      title: '',
      key: 'action',
      width: 60,
      render: (_, record) => (
        <RightOutlined style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }} />
      ),
    },
  ];

  useEffect(() => {
    api.devices(200).then(setDevices).catch(() => {}).finally(() => setLoading(false));
    const timer = setInterval(() => api.devices(200).then(setDevices).catch(() => {}), 15000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Table
      dataSource={devices}
      columns={columns}
      rowKey="id"
      loading={loading}
      pagination={{ pageSize: 15, size: 'small', showSizeChanger: false }}
      size="small"
      onRow={(record) => ({
        onClick: () => navigate(`/devices/${record.id}`),
        style: { cursor: 'pointer' },
      })}
    />
  );
}

export default function DevicesPage() {
  return (
    <div style={{ padding: 24 }}>
      <h2 style={{ margin: '0 0 20px', fontSize: 18, fontWeight: 600, color: 'var(--cyber-text)' }}>
        设备列表
      </h2>
      <DeviceTable />
    </div>
  );
}
