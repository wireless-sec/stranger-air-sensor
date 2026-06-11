import { Table, Tag, Card, Row, Col, Statistic, Button, Tooltip, message } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState, useCallback } from 'react';
import {
  GlobalOutlined, SafetyCertificateOutlined, CheckCircleOutlined,
} from '@ant-design/icons';
import { api } from '../api/client';
import type { CellTower } from '../types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

export default function CellTowersPage() {
  const [towers, setTowers] = useState<CellTower[]>([]);
  const [loading, setLoading] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);

  const fetchTowers = useCallback(() => {
    api.cellTowers(200).then(setTowers).catch(() => {}).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchTowers();
    const timer = setInterval(fetchTowers, 15000);
    return () => clearInterval(timer);
  }, [fetchTowers]);

  const knownTowers = towers.filter(t => t.is_known);
  const unknownTowers = towers.filter(t => !t.is_known);

  const handleMarkKnown = useCallback(async (id: number) => {
    try {
      await api.markTowerKnown(id);
      message.success('已标记为已知基站');
      fetchTowers();
    } catch {
      message.error('标记失败');
    }
  }, [fetchTowers]);

  const handleMarkAllKnown = useCallback(async () => {
    setMarkingAll(true);
    try {
      const result = await api.markAllTowersKnown();
      message.success(`已将 ${result.updated} 个基站标记为已知`);
      fetchTowers();
    } catch {
      message.error('标记失败');
    } finally {
      setMarkingAll(false);
    }
  }, [fetchTowers]);

  const columns: ColumnsType<CellTower> = [
    {
      title: '频段',
      dataIndex: 'band',
      key: 'band',
      width: 100,
      render: (band: string | null) => (
        <Tag color="geekblue" style={{ fontSize: 11, fontFamily: 'var(--cyber-mono)' }}>
          {band || '—'}
        </Tag>
      ),
    },
    {
      title: '网络类型',
      dataIndex: 'network_type',
      key: 'network_type',
      width: 90,
      render: (type: string | null) => {
        const color = type === '5G' ? '#722ed1' : type === '4G' || type === 'LTE' ? '#1677ff' : type === '3G' || type === 'UMTS' ? '#fa8c16' : '#52c41a';
        return <Tag color={color} style={{ fontSize: 11 }}>{type || '—'}</Tag>;
      },
    },
    {
      title: 'MCC/MNC',
      key: 'mcc_mnc',
      width: 100,
      render: (_, r) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>
          {r.mcc ?? '—'}/{r.mnc ?? '—'}
        </span>
      ),
    },
    {
      title: 'PCI',
      dataIndex: 'pci',
      key: 'pci',
      width: 60,
      render: (pci: number | null) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>{pci ?? '—'}</span>
      ),
    },
    {
      title: 'ARFCN',
      dataIndex: 'arfcn',
      key: 'arfcn',
      width: 80,
      render: (arfcn: number | null) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>{arfcn ?? '—'}</span>
      ),
    },
    {
      title: '信号强度',
      dataIndex: 'signal_strength',
      key: 'signal_strength',
      width: 90,
      sorter: (a, b) => (a.signal_strength ?? -200) - (b.signal_strength ?? -200),
      render: (s: number | null) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)', color: s && s > -60 ? '#52c41a' : s && s > -80 ? '#fa8c16' : '#ff4d4f' }}>
          {s ?? '—'} dBm
        </span>
      ),
    },
    {
      title: '频率',
      dataIndex: 'frequency_hz',
      key: 'frequency_hz',
      width: 110,
      render: (hz: number | null) => (
        <span style={{ fontSize: 12, fontFamily: 'var(--cyber-mono)' }}>
          {hz ? `${(hz / 1e6).toFixed(1)} MHz` : '—'}
        </span>
      ),
    },
    {
      title: '来源',
      dataIndex: 'source',
      key: 'source',
      width: 70,
      render: (s: string | null) => (
        <Tag style={{ fontSize: 10 }}>{s || '—'}</Tag>
      ),
    },
    {
      title: '身份',
      dataIndex: 'is_known',
      key: 'is_known',
      width: 80,
      render: (known: boolean) => known ? (
        <Tag color="green" style={{ fontSize: 11 }}>已知</Tag>
      ) : (
        <Tag color="red" style={{ fontSize: 11 }}>未知</Tag>
      ),
    },
    {
      title: '最近检测',
      dataIndex: 'update_time',
      key: 'update_time',
      width: 110,
      defaultSortOrder: 'descend',
      sorter: (a, b) => (a.update_time || '').localeCompare(b.update_time || ''),
      render: (t: string | null) => (
        <span style={{ fontSize: 12, color: 'var(--cyber-text-dim)' }}>
          {t ? dayjs(t).fromNow() : '—'}
        </span>
      ),
    },
    {
      title: '',
      key: 'action',
      width: 60,
      render: (_, record) => (
        !record.is_known ? (
          <Tooltip title="标记为已知">
            <Button
              type="link"
              size="small"
              icon={<SafetyCertificateOutlined />}
              onClick={() => handleMarkKnown(record.id)}
              style={{ fontSize: 12, color: '#52c41a' }}
            />
          </Tooltip>
        ) : null
      ),
    },
  ];

  return (
    <div style={{ padding: '24px 28px' }}>
      <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
        <GlobalOutlined style={{ color: 'var(--cyber-primary)', fontSize: 22 }} />
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--cyber-text)' }}>
            蜂窝基站监测
          </h2>
          <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            检测到的周围蜂窝基站 · 支持RTL-SDR和USB Modem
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
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="检测基站"
              value={towers.length}
              prefix={<GlobalOutlined />}
              valueStyle={{ color: 'var(--cyber-primary)', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="已知基站"
              value={knownTowers.length}
              prefix={<CheckCircleOutlined />}
              valueStyle={{ color: '#52c41a', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
        <Col span={8}>
          <Card size="small" style={{ textAlign: 'center' }}>
            <Statistic
              title="未知基站"
              value={unknownTowers.length}
              prefix={<SafetyCertificateOutlined />}
              valueStyle={{ color: unknownTowers.length > 0 ? '#ff4d4f' : '#52c41a', fontSize: 22, fontFamily: 'var(--cyber-mono)' }}
            />
          </Card>
        </Col>
      </Row>

      <Table
        dataSource={towers}
        columns={columns}
        rowKey="id"
        loading={loading}
        pagination={{ pageSize: 15, size: 'small', showTotal: (total) => `共 ${total} 个基站` }}
        size="small"
      />
    </div>
  );
}
