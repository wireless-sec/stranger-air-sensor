import { Card, Col, Row, Typography } from 'antd';
import StatsCards from '../components/StatsCards';
import DeviceTable from '../components/DeviceTable';
import WifiTable from '../components/WifiTable';
import BeaconStream from '../components/BeaconStream';
import AssociationGraph from '../components/AssociationGraph';

const { Title } = Typography;

export default function Dashboard() {
  return (
    <div style={{ padding: 24 }}>
      <Title level={3} className="neon-text" style={{ marginBottom: 24 }}>
        Stranger Air Sensor
      </Title>
      <StatsCards />
      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={16}>
          <Card title={<span className="neon-text" style={{ fontSize: 14 }}>信标包流</span>} className="neon-border">
            <BeaconStream />
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card title={<span className="neon-text" style={{ fontSize: 14 }}>检测设备</span>} className="neon-border">
            <DeviceTable />
          </Card>
        </Col>
      </Row>
      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        <Col xs={24} lg={12}>
          <Card title={<span className="neon-text" style={{ fontSize: 14 }}>WiFi 接入点</span>} className="neon-border">
            <WifiTable />
          </Card>
        </Col>
        <Col xs={24} lg={12}>
          <Card title={<span className="neon-text" style={{ fontSize: 14 }}>设备-AP 关联</span>} className="neon-border">
            <AssociationGraph />
          </Card>
        </Col>
      </Row>
    </div>
  );
}
