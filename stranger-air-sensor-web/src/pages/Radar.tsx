import { Card, Row, Col, Tag, Typography, Tooltip, Collapse, Badge, Table } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  RadarChartOutlined, QuestionCircleOutlined, InfoCircleOutlined,
  GlobalOutlined, ApiOutlined, LaptopOutlined, SafetyCertificateOutlined,
  ClockCircleOutlined, ThunderboltOutlined,
} from '@ant-design/icons';
import RadarView from '../components/RadarView';
import { useEffect, useState, useCallback } from 'react';
import { api } from '../api/client';
import type { RadarDevice } from '../types';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';

dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

const { Text, Paragraph } = Typography;

function getDistanceTag(rssi: number | null) {
  if (rssi === null) return <Tag style={{ fontSize: 10 }}>—</Tag>;
  if (rssi > -40) return <Tag color="green" style={{ fontSize: 10 }}>很近</Tag>;
  if (rssi > -60) return <Tag color="blue" style={{ fontSize: 10 }}>较近</Tag>;
  if (rssi > -80) return <Tag color="orange" style={{ fontSize: 10 }}>较远</Tag>;
  return <Tag color="red" style={{ fontSize: 10 }}>很远</Tag>;
}

function getTypeTag(dev: RadarDevice) {
  if (dev.type === 'cellular') return <Tag color="purple" style={{ fontSize: 10 }}>基站</Tag>;
  if (dev.type === 'ble') return <Tag color="blue" style={{ fontSize: 10 }}>BLE</Tag>;
  return <Tag color="geekblue" style={{ fontSize: 10 }}>WiFi</Tag>;
}

function getIdentityTag(dev: RadarDevice) {
  if (dev.type === 'cellular') return dev.is_known ? <Tag color="green" style={{ fontSize: 10 }}>已知</Tag> : <Tag color="red" style={{ fontSize: 10 }}>未知</Tag>;
  if (dev.is_known) return <Tag color="green" style={{ fontSize: 10 }}>已知</Tag>;
  if (dev.is_random_mac) return <Tag color="orange" style={{ fontSize: 10 }}>随机MAC</Tag>;
  return <Tag color="red" style={{ fontSize: 10 }}>陌生人</Tag>;
}

const deviceColumns: ColumnsType<RadarDevice> = [
  {
    title: '设备',
    dataIndex: 'mac_address',
    key: 'mac',
    width: 160,
    render: (mac: string, r) => (
      <span style={{ fontFamily: 'var(--cyber-mono)', fontSize: 11, color: 'var(--cyber-text)' }}>
        {r.type === 'cellular' ? (r.name || mac) : mac}
      </span>
    ),
  },
  {
    title: '类型',
    key: 'type',
    width: 50,
    render: (_, r) => getTypeTag(r),
  },
  {
    title: '身份',
    key: 'identity',
    width: 70,
    render: (_, r) => getIdentityTag(r),
  },
  {
    title: '信号',
    dataIndex: 'signal_strength',
    key: 'signal',
    width: 70,
    sorter: (a, b) => (a.signal_strength ?? -200) - (b.signal_strength ?? -200),
    defaultSortOrder: 'descend',
    render: (s: number | null) => (
      <span style={{ fontSize: 11, fontFamily: 'var(--cyber-mono)', color: s && s > -60 ? '#52c41a' : s && s > -80 ? '#fa8c16' : '#ff4d4f' }}>
        {s ?? '—'} dBm
      </span>
    ),
  },
  {
    title: '距离',
    dataIndex: 'signal_strength',
    key: 'distance',
    width: 50,
    render: (s: number | null) => getDistanceTag(s),
  },
  {
    title: '定位',
    key: 'position',
    width: 50,
    render: (_, r) => r.position_quality === 'triangulated'
      ? <Tag color="green" style={{ fontSize: 10 }}>📍 精准</Tag>
      : r.position_quality === 'bilateral'
        ? <Tag color="orange" style={{ fontSize: 10 }}>📍 粗略</Tag>
        : <Tag style={{ fontSize: 10, color: '#bbb' }}>? 未知</Tag>,
  },
];

export default function RadarPage() {
  const [devices, setDevices] = useState<RadarDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdate, setLastUpdate] = useState<Date>(new Date());

  const fetchRadar = useCallback(() => {
    api.radar().then(data => {
      setDevices(data);
      setLastUpdate(new Date());
    }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchRadar();
    const timer = setInterval(fetchRadar, 5000);
    return () => clearInterval(timer);
  }, [fetchRadar]);

  const wifiDevices = devices.filter(d => d.type === 'wifi');
  const bleDevices = devices.filter(d => d.type === 'ble');
  const cellTowers = devices.filter(d => d.type === 'cellular');
  const onlineDevices = devices.filter(d => d.is_online);
  const strangers = devices.filter(d => !d.is_known && d.type !== 'cellular');
  const unknownTowers = devices.filter(d => !d.is_known && d.type === 'cellular');
  const triangulated = devices.filter(d => d.position_quality === 'triangulated');
  const [sensorCount, setSensorCount] = useState(0);

  useEffect(() => {
    api.sensors().then(s => setSensorCount(s.filter(x => x.is_active && x.pos_x !== null).length)).catch(() => {});
  }, []);

  // Device with signal data
  const withSignal = devices.filter(d => d.signal_strength !== null);
  const avgSignal = withSignal.length > 0
    ? Math.round(withSignal.reduce((sum, d) => sum + (d.signal_strength || 0), 0) / withSignal.length)
    : null;

  const formatTime = (date: Date) => {
    const diff = Math.floor((Date.now() - date.getTime()) / 1000);
    if (diff < 5) return '刚刚';
    if (diff < 60) return `${diff}秒前`;
    return `${Math.floor(diff / 60)}分钟前`;
  };

  return (
    <div style={{ padding: '24px 28px' }}>
      {/* Header */}
      <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
        <RadarChartOutlined style={{ color: 'var(--cyber-primary)', fontSize: 22 }} />
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--cyber-text)' }}>
            设备雷达
          </h2>
          <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            实时监测周围无线设备 · 信号强度定位 · 5秒自动刷新
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Tooltip title={`上次更新: ${lastUpdate.toLocaleTimeString()}`}>
            <Tag color="blue" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}>
              <ClockCircleOutlined /> {formatTime(lastUpdate)}
            </Tag>
          </Tooltip>
          <Tag color="geekblue" style={{ fontSize: 12 }}>
            共 {devices.length} 个信号源
          </Tag>
        </div>
      </div>

      {/* How It Works - collapsible explanation */}
      <Collapse
        ghost
        style={{ marginBottom: 16 }}
        items={[{
          key: 'help',
          label: (
            <span style={{ fontSize: 13, color: 'var(--cyber-primary)', cursor: 'pointer' }}>
              <QuestionCircleOutlined style={{ marginRight: 6 }} />
              这个页面是什么？原理是什么？
            </span>
          ),
          children: (
            <div style={{ background: 'rgba(22, 119, 255, 0.03)', borderRadius: 8, padding: '16px 20px' }}>
              <Row gutter={24}>
                <Col span={12}>
                  <div style={{ fontSize: 13, lineHeight: 1.8, color: 'var(--cyber-text)' }}>
                    <div style={{ fontWeight: 600, marginBottom: 8 }}>📡 工作原理</div>
                    <div>1. 传感器通过 WiFi 监听模式捕获周围的无线数据帧</div>
                    <div>2. 从每帧的 RadioTap 头中提取 <Tooltip title="Received Signal Strength Indicator，即接收信号强度指示"><u style={{ cursor: 'help' }}>RSSI 信号强度</u></Tooltip>（单位: dBm）</div>
                    <div>3. 信号越强（数值越接近0），设备距离传感器越近</div>
                    <div>4. 通过信号衰减模型估算出设备的大致距离</div>
                    <div>5. <b>方向估算（三角定位）：</b>需要 <span style={{ color: '#fa8c16', fontWeight: 700 }}>至少 3 个传感器</span> 布置在不同位置，通过信号强度的差异计算出设备的真实位置 (📍)</div>
                    <div>6. <b>1-2个传感器时：</b>无法确定方向，设备仅按信号强度估算距离，显示在随机角度</div>
                    <div style={{ fontSize: 12, color: 'var(--cyber-text-dim)', marginTop: 6, padding: '6px 10px', background: 'rgba(250, 140, 22, 0.08)', borderRadius: 4 }}>
                      ⚠️ <b>注意：</b>当前雷达上设备的方向角来自 MAC 地址哈希，<b>不代表真实方位</b>。需要部署 3 台以上传感器并在页面注册位置后，才能启用三角定位确定真实方向。
                    </div>
                  </div>
                </Col>
                <Col span={12}>
                  <div style={{ fontSize: 13, lineHeight: 1.8, color: 'var(--cyber-text)' }}>
                    <div style={{ fontWeight: 600, marginBottom: 8 }}>📏 距离估算说明</div>
                    <div>RSSI → 距离转换使用简化对数模型：</div>
                    <div style={{ fontFamily: 'monospace', background: 'rgba(0,0,0,0.04)', padding: '4px 8px', borderRadius: 4, margin: '4px 0', fontSize: 12 }}>
                      distance ≈ 10<sup>(|RSSI| - 30) / 20</sup> 米
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--cyber-text-dim)', marginTop: 4 }}>
                      * 距离为估算值，受墙壁、人体、天线方向等环境因素影响
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--cyber-text-dim)' }}>
                      * 无信号数据的设备默认显示在雷达中部位置
                    </div>
                  </div>
                  <div style={{ fontSize: 13, lineHeight: 1.8, color: 'var(--cyber-text)', marginTop: 12 }}>
                    <div style={{ fontWeight: 600, marginBottom: 8 }}>🎨 颜色含义</div>
                    <div><span style={{ color: '#52c41a' }}>● 绿色</span> = 已标记为已知的设备</div>
                    <div><span style={{ color: '#ff4d4f' }}>● 红色</span> = 未知设备（陌生人）</div>
                    <div><span style={{ color: '#fa8c16' }}>● 橙色</span> = 使用随机MAC地址的设备（通常是手机）</div>
                    <div><span style={{ color: '#1890ff' }}>● 蓝色</span> = BLE 蓝牙设备</div>
                    <div><span style={{ color: '#722ed1' }}>◆ 紫色菱形</span> = 蜂窝基站</div>
                  </div>
                </Col>
              </Row>
            </div>
          ),
        }]}
      />

      <Row gutter={[16, 16]}>
        {/* Radar canvas */}
        <Col xs={24} xl={18}>
          <Card
            loading={loading}
            styles={{ body: { padding: '16px 16px 32px', display: 'flex', justifyContent: 'center' } }}
          >
            <RadarView />
          </Card>
        </Col>

        {/* Stats sidebar */}
        <Col xs={24} xl={6}>
          {/* Device counts */}
          <Card
            title={
              <span style={{ fontSize: 12, letterSpacing: 0.5 }}>
                <ThunderboltOutlined style={{ marginRight: 6 }} />
                信号源统计
              </span>
            }
            style={{ marginBottom: 16 }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13 }}>
                  <LaptopOutlined style={{ marginRight: 6, color: '#722ed1' }} />
                  WiFi 设备
                  <Tooltip title="通过 WiFi 监听模式捕获的 Probe Request 帧检测到的设备">
                    <InfoCircleOutlined style={{ marginLeft: 4, color: '#bbb', fontSize: 10 }} />
                  </Tooltip>
                </span>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#722ed1' }}>{wifiDevices.length}</Text>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13 }}>
                  <ApiOutlined style={{ marginRight: 6, color: '#1890ff' }} />
                  BLE 蓝牙
                  <Tooltip title="通过蓝牙扫描检测到的低功耗蓝牙设备（手表、耳机等）">
                    <InfoCircleOutlined style={{ marginLeft: 4, color: '#bbb', fontSize: 10 }} />
                  </Tooltip>
                </span>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#1890ff' }}>{bleDevices.length}</Text>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13 }}>
                  <GlobalOutlined style={{ marginRight: 6, color: '#722ed1' }} />
                  蜂窝基站
                  <Tooltip title="通过 RTL-SDR 或 USB Modem 检测到的周围蜂窝基站，未知基站可能是伪基站">
                    <InfoCircleOutlined style={{ marginLeft: 4, color: '#bbb', fontSize: 10 }} />
                  </Tooltip>
                </span>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#722ed1' }}>{cellTowers.length}</Text>
              </div>
              <div style={{ borderTop: '1px solid var(--cyber-border)', margin: '4px 0' }} />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13 }}>
                  <Badge status="success" style={{ marginRight: 6 }} />
                  在线设备
                  <Tooltip title="最近1小时内检测到信号的设备视为在线">
                    <InfoCircleOutlined style={{ marginLeft: 4, color: '#bbb', fontSize: 10 }} />
                  </Tooltip>
                </span>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#52c41a' }}>{onlineDevices.length}</Text>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13 }}>
                  <SafetyCertificateOutlined style={{ marginRight: 6, color: strangers.length > 0 ? '#ff4d4f' : '#52c41a' }} />
                  陌生人
                  <Tooltip title="未标记为已知的 WiFi/BLE 设备，可能是路过的人或潜在威胁">
                    <InfoCircleOutlined style={{ marginLeft: 4, color: '#bbb', fontSize: 10 }} />
                  </Tooltip>
                </span>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: strangers.length > 0 ? '#ff4d4f' : '#52c41a' }}>{strangers.length}</Text>
              </div>
              {unknownTowers.length > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 13 }}>
                    <SafetyCertificateOutlined style={{ marginRight: 6, color: '#ff4d4f' }} />
                    未知基站
                    <Tooltip title="未标记为已知的蜂窝基站，可能是伪基站(IMSI Catcher)，建议排查">
                      <InfoCircleOutlined style={{ marginLeft: 4, color: '#bbb', fontSize: 10 }} />
                    </Tooltip>
                  </span>
                  <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#ff4d4f' }}>{unknownTowers.length}</Text>
                </div>
              )}
              <div style={{ borderTop: '1px solid var(--cyber-border)', margin: '4px 0' }} />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 13 }}>
                  <GlobalOutlined style={{ marginRight: 6, color: '#13c2c2' }} />
                  定位传感器
                  <Tooltip title="已注册并配置了位置的传感器。3个以上可启用三角定位。">
                    <InfoCircleOutlined style={{ marginLeft: 4, color: '#bbb', fontSize: 10 }} />
                  </Tooltip>
                </span>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#13c2c2' }}>{sensorCount}</Text>
              </div>
              {sensorCount < 3 && (
                <div style={{ marginTop: 8, padding: '6px 10px', background: 'rgba(250, 140, 22, 0.06)', borderRadius: 4, fontSize: 11, color: '#fa8c16', lineHeight: 1.5 }}>
                  ⚠️ 需要至少 <b>{3 - sensorCount}</b> 个传感器（已配置 {sensorCount} 个）才能启用真实三角定位
                </div>
              )}
              {triangulated.length > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 13 }}>
                    <RadarChartOutlined style={{ marginRight: 6, color: '#52c41a' }} />
                    已定位设备
                    <Tooltip title="通过多传感器三角定位确定真实坐标的设备（📍标记）">
                      <InfoCircleOutlined style={{ marginLeft: 4, color: '#bbb', fontSize: 10 }} />
                    </Tooltip>
                  </span>
                  <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#52c41a' }}>{triangulated.length}</Text>
                </div>
              )}
            </div>
          </Card>

          {/* Signal quality */}
          {avgSignal !== null && (
            <Card
              title={
                <span style={{ fontSize: 12, letterSpacing: 0.5 }}>
                  <ThunderboltOutlined style={{ marginRight: 6 }} />
                  信号概况
                </span>
              }
              style={{ marginBottom: 16 }}
            >
              <div style={{ textAlign: 'center', padding: '8px 0' }}>
                <div style={{ fontSize: 28, fontFamily: 'var(--cyber-mono)', fontWeight: 700, color: avgSignal > -60 ? '#52c41a' : avgSignal > -75 ? '#fa8c16' : '#ff4d4f' }}>
                  {avgSignal} <span style={{ fontSize: 14 }}>dBm</span>
                </div>
                <div style={{ fontSize: 12, color: 'var(--cyber-text-dim)', marginTop: 4 }}>
                  平均信号强度（{withSignal.length}/{devices.length} 有数据）
                </div>
              </div>
            </Card>
          )}

          {/* Distance explanation */}
          <Card
            title={
              <span style={{ fontSize: 12, letterSpacing: 0.5 }}>
                <RadarChartOutlined style={{ marginRight: 6 }} />
                信号强度参考
              </span>
            }
          >
            <div style={{ fontSize: 12, color: 'var(--cyber-text-dim)', lineHeight: 2.2 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>📡 -20 ~ -40 dBm</span>
                <Tag color="green" style={{ fontSize: 10, lineHeight: '18px' }}>很近 ~1-3m</Tag>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>📡 -40 ~ -60 dBm</span>
                <Tag color="blue" style={{ fontSize: 10, lineHeight: '18px' }}>较近 ~3-10m</Tag>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>📡 -60 ~ -80 dBm</span>
                <Tag color="orange" style={{ fontSize: 10, lineHeight: '18px' }}>较远 ~10-30m</Tag>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>📡 -80 ~ -90 dBm</span>
                <Tag color="red" style={{ fontSize: 10, lineHeight: '18px' }}>很远 ~30-50m+</Tag>
              </div>
              <div style={{ marginTop: 10, fontSize: 11, opacity: 0.7, lineHeight: 1.6 }}>
                <div>💡 雷达中心 = 传感器位置</div>
                <div>💡 距离越近 = 信号越强</div>
                <div>💡 菱形标记 = 蜂窝基站</div>
                <div>💡 悬停查看设备详情</div>
              </div>
            </div>
          </Card>
        </Col>
      </Row>

      {/* Device list below radar */}
      <Card
        title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>📋 设备详情列表</span>}
        style={{ marginTop: 16 }}
        styles={{ body: { padding: '8px 16px' } }}
      >
        <Table
          dataSource={devices}
          columns={deviceColumns}
          rowKey="id"
          size="small"
          pagination={false}
          scroll={{ y: 240 }}
          locale={{ emptyText: '暂无设备数据 — 请确保传感器正在运行' }}
        />
      </Card>
    </div>
  );
}
