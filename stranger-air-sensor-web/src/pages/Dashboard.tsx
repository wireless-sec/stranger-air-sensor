import { Card, Col, Row, Typography, Space } from 'antd';
import { RadarChartOutlined } from '@ant-design/icons';
import StatsCards from '../components/StatsCards';
import DeviceTable from '../components/DeviceTable';
import WifiTable from '../components/WifiTable';
import BeaconStream from '../components/BeaconStream';
import AssociationTable from '../components/AssociationTable';

const { Title, Text } = Typography;

export default function Dashboard() {
  return (
    <div style={{ padding: '24px 28px', minHeight: '100vh' }}>
      <div style={{ marginBottom: 24, display: 'flex', alignItems: 'center', gap: 12 }}>
        <RadarChartOutlined style={{ color: 'var(--cyber-primary)', fontSize: 24 }} />
        <div>
          <Title level={4} style={{ margin: 0, color: 'var(--cyber-text)', fontWeight: 600 }}>
            Stranger Air Sensor
          </Title>
          <Text style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            无线信号监控仪表盘
          </Text>
        </div>
      </div>

      <StatsCards />

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={16}>
          <Card
            title={
              <Space>
                <span style={{ color: 'var(--cyber-success)', fontSize: 8 }}>&#9679;</span>
                <span style={{ fontSize: 12, letterSpacing: 0.5 }}>信标包流 / BEACON STREAM</span>
              </Space>
            }
            styles={{ body: { padding: 0 } }}
          >
            <BeaconStream />
          </Card>
        </Col>
        <Col xs={24} xl={8}>
          <Card
            title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>检测设备 / DEVICES</span>}
          >
            <DeviceTable />
          </Card>
        </Col>
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} xl={12}>
          <Card
            title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>WiFi 接入点 / ACCESS POINTS</span>}
          >
            <WifiTable />
          </Card>
        </Col>
        <Col xs={24} xl={12}>
          <Card
            title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>设备-AP 关联 / ASSOCIATIONS</span>}
          >
            <AssociationTable />
          </Card>
        </Col>
      </Row>
    </div>
  );
}
