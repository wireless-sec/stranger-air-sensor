import { Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Device } from '../types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

function getDistanceTag(rssi: number | null) {
  if (rssi === null) return <Tag style={{ fontSize: 10 }}>—</Tag>;
  if (rssi > -40) return <Tag color="green" style={{ fontSize: 10 }}>很近</Tag>;
  if (rssi > -60) return <Tag color="blue" style={{ fontSize: 10 }}>较近</Tag>;
  if (rssi > -80) return <Tag color="orange" style={{ fontSize: 10 }}>较远</Tag>;
  return <Tag color="red" style={{ fontSize: 10 }}>很远</Tag>;
}

function inferDeviceType(d: Device): string {
  // Heuristic: random MAC + strong signal + probe wifis = smartphone
  if (d.is_random_mac && d.wifi_count > 0 && d.duration_seconds < 7200) return '手机';
  if (d.is_random_mac && d.duration_seconds < 7200) return '移动设备';
  if (d.is_random_mac) return '随机MAC设备';
  if (d.wifi_count > 2) return '工作站';
  if (d.wifi_count > 0) return 'WiFi客户端';
  if (d.duration_seconds > 86400) return '常驻设备';
  return '临时设备';
}

const columns: ColumnsType<Device> = [
  {
    title: 'MAC 地址',
    dataIndex: 'mac_address',
    key: 'mac_address',
    width: 160,
    render: (mac: string, record) => (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Tag style={{ fontFamily: 'var(--cyber-mono)', fontSize: 11, background: 'rgba(22,119,255,0.06)', borderColor: 'rgba(22,119,255,0.2)', color: '#1677ff' }}>
          {mac}
        </Tag>
        {record.vendor && (
          <span style={{ fontSize: 10, color: 'var(--cyber-text-dim)', paddingLeft: 4 }}>
            {record.vendor}
          </span>
        )}
      </div>
    ),
  },
  {
    title: '类型推断',
    key: 'device_type',
    width: 80,
    render: (_, record) => {
      const dt = inferDeviceType(record);
      const color = dt === '手机' ? 'purple' : dt === '移动设备' ? 'orange' : dt === '工作站' ? 'blue' : 'default';
      return <Tag color={color} style={{ fontSize: 10 }}>{dt}</Tag>;
    },
  },
  {
    title: '距离',
    dataIndex: 'last_signal_strength',
    key: 'distance',
    width: 60,
    render: (rssi: number | null) => getDistanceTag(rssi),
  },
  {
    title: '首次发现',
    dataIndex: 'create_time',
    key: 'create_time',
    width: 110,
    render: (t: string | null) => (
      <span style={{ color: 'var(--cyber-text-dim)', fontSize: 11, fontFamily: 'var(--cyber-mono)' }}>
        {t ? dayjs(t).format('MM-DD HH:mm') : '-'}
      </span>
    ),
  },
  {
    title: '最近活动',
    dataIndex: 'update_time',
    key: 'update_time',
    width: 110,
    render: (t: string | null) => (
      <span style={{ color: 'var(--cyber-text-dim)', fontSize: 11, fontFamily: 'var(--cyber-mono)' }}>
        {t ? dayjs(t).fromNow() : '-'}
      </span>
    ),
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
      pagination={{ pageSize: 8, size: 'small', showSizeChanger: false }}
      size="small"
    />
  );
}
