import { Table, Tag, Card, Row, Col, Statistic, Button, message, Space, Badge, Empty } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState, useCallback } from 'react';
import { ApiOutlined, CheckCircleOutlined, EnvironmentOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { api } from '../api/client';
import type { Sensor, SensorCapability } from '../types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

const HEALTH_COLOR: Record<Sensor['health'], string> = {
  active: 'green',
  stale: 'orange',
  offline: 'red',
  unknown: 'default',
};
const HEALTH_LABEL: Record<Sensor['health'], string> = {
  active: '在线',
  stale: '超时',
  offline: '离线',
  unknown: '未知',
};

export default function SensorManagementPage() {
  const [sensors, setSensors] = useState<Sensor[]>([]);
  const [caps, setCaps] = useState<SensorCapability[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchAll = useCallback(() => {
    Promise.all([api.sensors(), api.sensorCapabilities()])
      .then(([s, c]) => { setSensors(s); setCaps(c); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchAll();
    const timer = setInterval(fetchAll, 10000);
    return () => clearInterval(timer);
  }, [fetchAll]);

  const handleDelete = useCallback(async (id: number) => {
    try {
      await api.deleteSensor(id);
      message.success('已删除传感器');
      fetchAll();
    } catch {
      message.error('删除失败');
    }
  }, [fetchAll]);

  const activeCount = sensors.filter(s => s.health === 'active').length;
  const readyCaps = caps.filter(c => c.ready_count > 0).length;

  const columns: ColumnsType<Sensor> = [
    {
      title: '传感器 ID', dataIndex: 'sensor_id', key: 'sensor_id', width: 150,
      render: (id: string) => (
        <span style={{ fontFamily: 'var(--cyber-mono)', fontSize: 12, color: 'var(--cyber-primary)' }}>{id}</span>
      ),
    },
    {
      title: '名称', dataIndex: 'name', key: 'name', width: 120,
      render: (n: string | null) => n || <span style={{ color: 'var(--cyber-text-dim)' }}>-</span>,
    },
    {
      title: '健康状态', dataIndex: 'health', key: 'health', width: 90,
      render: (h: Sensor['health']) => (
        <Tag color={HEALTH_COLOR[h]} style={{ fontSize: 11 }}>{HEALTH_LABEL[h]}</Tag>
      ),
    },
    {
      title: '能力', dataIndex: 'capabilities', key: 'capabilities',
      render: (capsArr: string[]) => (
        <Space size={4} wrap>
          {capsArr.length ? capsArr.map(c => (
            <Tag key={c} color="geekblue" style={{ fontSize: 10 }}>{c}</Tag>
          )) : <span style={{ color: 'var(--cyber-text-dim)' }}>-</span>}
        </Space>
      ),
    },
    {
      title: '版本', dataIndex: 'version', key: 'version', width: 80,
      render: (v: string | null) => v
        ? <span style={{ fontSize: 11, fontFamily: 'var(--cyber-mono)', color: 'var(--cyber-text-dim)' }}>{v}</span>
        : '-',
    },
    {
      title: '最近心跳', dataIndex: 'last_heartbeat_at', key: 'last_heartbeat_at', width: 110,
      render: (t: string | null) => t
        ? <span style={{ fontSize: 11, color: 'var(--cyber-text-dim)' }}>{dayjs(t).fromNow()}</span>
        : <span style={{ color: 'var(--cyber-text-dim)' }}>-</span>,
    },
    {
      title: '位置', key: 'pos', width: 120,
      render: (_, r) => (r.pos_x != null && r.pos_y != null)
        ? <span style={{ fontSize: 11, fontFamily: 'var(--cyber-mono)' }}><EnvironmentOutlined /> {r.pos_x}, {r.pos_y}</span>
        : <span style={{ color: 'var(--cyber-text-dim)' }}>-</span>,
    },
    {
      title: '', key: 'action', width: 70,
      render: (_, r) => (
        <Button type="link" size="small" danger onClick={() => handleDelete(r.id)}>删除</Button>
      ),
    },
  ];

  return (
    <div style={{ padding: '24px 28px' }}>
      <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
        <ApiOutlined style={{ color: 'var(--cyber-primary)', fontSize: 22 }} />
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--cyber-text)' }}>传感器管理</h2>
          <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            探测系统所需能力清单与已注册传感器的就绪状态
          </span>
        </div>
      </div>

      <Row gutter={16} style={{ marginBottom: 16 }}>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic title="已注册传感器" value={sensors.length}
              prefix={<ApiOutlined />}
              valueStyle={{ color: 'var(--cyber-primary)', fontSize: 22, fontFamily: 'var(--cyber-mono)' }} />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic title="在线" value={activeCount}
              prefix={<CheckCircleOutlined />}
              valueStyle={{ color: activeCount > 0 ? '#52c41a' : '#fa8c16', fontSize: 22, fontFamily: 'var(--cyber-mono)' }} />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic title="能力就绪" value={`${readyCaps}/${caps.length}`}
              prefix={<ThunderboltOutlined />}
              valueStyle={{ color: readyCaps === caps.length ? '#52c41a' : '#fa8c16', fontSize: 22, fontFamily: 'var(--cyber-mono)' }} />
          </Card>
        </Col>
      </Row>

      <Card size="small" title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>探测系统所需能力 / REQUIRED CAPABILITIES</span>}
        style={{ marginBottom: 16 }}>
        {caps.length === 0 ? <Empty description="暂无能力清单" /> : (
          <Table<SensorCapability>
            rowKey="key"
            dataSource={caps}
            pagination={false}
            size="small"
            columns={[
              { title: '能力', dataIndex: 'label', key: 'label' },
              { title: '说明', dataIndex: 'desc', key: 'desc' },
              {
                title: '状态', key: 'ready', width: 100,
                render: (_, c) => c.ready_count > 0
                  ? <Badge status="success" text={`就绪 (${c.ready_count})`} />
                  : <Badge status="error" text="未就绪" />,
              },
              {
                title: '就绪传感器', key: 'sensors', width: 200,
                render: (_, c) => c.ready_sensors.length
                  ? <span style={{ fontFamily: 'var(--cyber-mono)', fontSize: 11 }}>{c.ready_sensors.join(', ')}</span>
                  : <span style={{ color: 'var(--cyber-text-dim)' }}>-</span>,
              },
            ]}
          />
        )}
      </Card>

      <Table
        dataSource={sensors}
        columns={columns}
        rowKey="id"
        loading={loading}
        pagination={{ pageSize: 15, size: 'small', showTotal: (t) => `共 ${t} 个传感器` }}
        size="small"
        locale={{ emptyText: <Empty description="尚未有传感器注册心跳" /> }}
      />
    </div>
  );
}
