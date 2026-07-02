import { Card, Table, Tag, Button, Space, Segmented, message, Popconfirm } from 'antd';
import { WarningOutlined } from '@ant-design/icons';
import { useEffect, useState, useCallback } from 'react';
import { api } from '../api/client';
import { useWebSocket } from '../hooks/useWebSocket';
import type { StrangerAlert } from '../types';

const LEVEL_COLOR: Record<string, string> = { high: 'red', medium: 'orange', low: 'blue' };

export default function Alerts() {
  const { messages } = useWebSocket(['stranger_alert']);
  const [alerts, setAlerts] = useState<StrangerAlert[]>([]);
  const [filter, setFilter] = useState<string>('unresolved');
  const [loading, setLoading] = useState(false);

  const reload = useCallback(() => {
    setLoading(true);
    api.alerts(filter === 'unresolved' ? { resolved: 'false', limit: 200 }
              : filter === 'resolved' ? { resolved: 'true', limit: 200 }
              : { limit: 200 })
      .then(setAlerts)
      .catch(() => message.error('加载告警失败'))
      .finally(() => setLoading(false));
  }, [filter]);

  useEffect(() => { reload(); }, [reload]);

  // 收到新告警时刷新列表
  useEffect(() => {
    if (messages.some((m) => m.channel === 'stranger_alert')) reload();
  }, [messages, reload]);

  const handleResolve = async (id: number) => {
    await api.resolveAlert(id);
    message.success('已标记为已处理');
    reload();
  };

  const handleResolveAll = async () => {
    const { updated } = await api.resolveAllAlerts();
    message.success(`已处理 ${updated} 条`);
    reload();
  };

  return (
    <div style={{ padding: '24px 28px', minHeight: '100vh' }}>
      <Card
        title={
          <Space>
            <WarningOutlined style={{ color: '#ff4d4f' }} />
            <span style={{ fontSize: 14, letterSpacing: 0.5 }}>陌生人告警 / STRANGER ALERTS</span>
          </Space>
        }
        extra={
          <Space>
            <Segmented
              value={filter}
              onChange={(v) => setFilter(v as string)}
              options={[
                { label: '未处理', value: 'unresolved' },
                { label: '已处理', value: 'resolved' },
                { label: '全部', value: 'all' },
              ]}
            />
            <Popconfirm title="将全部未处理告警标记为已处理？" onConfirm={handleResolveAll}>
              <Button>全部处理</Button>
            </Popconfirm>
          </Space>
        }
      >
        <Table<StrangerAlert>
          rowKey="id"
          loading={loading}
          dataSource={alerts}
          pagination={{ pageSize: 20 }}
          size="small"
          columns={[
            {
              title: '等级', dataIndex: 'alert_level', width: 90,
              render: (v: string) => <Tag color={LEVEL_COLOR[v] || 'default'}>{v.toUpperCase()}</Tag>,
            },
            { title: '风险', dataIndex: 'risk_score', width: 70, sorter: (a, b) => a.risk_score - b.risk_score },
            { title: '类型', dataIndex: 'device_type', width: 80 },
            {
              title: 'MAC', dataIndex: 'device_mac', width: 170,
              render: (v) => <span style={{ fontFamily: 'var(--cyber-mono)', fontSize: 11 }}>{v}</span>,
            },
            { title: 'SSID', dataIndex: 'ssid', width: 140, ellipsis: true },
            {
              title: '信号', dataIndex: 'signal_strength', width: 80,
              render: (v) => (v != null ? `${v} dBm` : '-'),
            },
            { title: '消息', dataIndex: 'message', ellipsis: true },
            {
              title: '时间', dataIndex: 'update_time', width: 160,
              render: (v: string | null) => (v ? new Date(v).toLocaleString() : '-'),
            },
            {
              title: '操作', width: 100,
              render: (_, row) => (
                !row.is_resolved
                  ? <Button size="small" type="link" onClick={() => handleResolve(row.id)}>标记已处理</Button>
                  : <Tag color="green">已处理</Tag>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
