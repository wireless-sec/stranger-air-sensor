import { ConfigProvider, theme, Layout, Menu } from 'antd';
import { DashboardOutlined, RadarChartOutlined, FieldTimeOutlined, LaptopOutlined, ApiOutlined, GlobalOutlined, WarningOutlined, SettingOutlined } from '@ant-design/icons';
import { BrowserRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import Dashboard from './pages/Dashboard';
import Timeline from './pages/Timeline';
import Devices from './pages/Devices';
import DeviceDetail from './pages/DeviceDetail';
import BLEDevices from './pages/BLEDevices';
import Radar from './pages/Radar';
import CellTowers from './pages/CellTowers';
import Alerts from './pages/Alerts';
import SensorManagement from './pages/SensorManagement';
import './styles/theme.css';

const { Sider, Content } = Layout;

function AppLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const selectedKey = location.pathname.startsWith('/devices') ? '/devices' :
                      location.pathname.startsWith('/ble') ? '/ble' :
                      location.pathname.startsWith('/alerts') ? '/alerts' :
                      location.pathname.startsWith('/sensors') ? '/sensors' :
                      location.pathname;

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider
        width={180}
        breakpoint="lg"
        collapsedWidth={0}
        style={{ overflow: 'auto', height: '100vh', position: 'fixed', left: 0, top: 0, bottom: 0 }}
      >
        <div style={{ padding: '20px 16px 16px', display: 'flex', alignItems: 'center', gap: 10, borderBottom: '1px solid var(--cyber-border)' }}>
          <RadarChartOutlined style={{ color: 'var(--cyber-primary)', fontSize: 22 }} />
          <span style={{ color: 'var(--cyber-primary)', fontSize: 15, fontWeight: 700, fontFamily: 'var(--cyber-mono)', letterSpacing: 1 }}>
            SAS
          </span>
        </div>
        <Menu
          mode="inline"
          selectedKeys={[selectedKey]}
          items={[
            { key: '/', icon: <DashboardOutlined />, label: '仪表盘' },
            { key: '/alerts', icon: <WarningOutlined />, label: '告警' },
            { key: '/radar', icon: <RadarChartOutlined />, label: '设备雷达' },
            { key: '/devices', icon: <LaptopOutlined />, label: 'WiFi 设备' },
            { key: '/ble', icon: <ApiOutlined />, label: 'BLE 设备' },
            { key: '/cellular', icon: <GlobalOutlined />, label: '蜂窝基站' },
            { key: '/timeline', icon: <FieldTimeOutlined />, label: '时间线' },
            { type: 'divider' as const },
            { key: 'sysmgmt', icon: <SettingOutlined />, label: '系统管理', children: [
              { key: '/sensors', icon: <ApiOutlined />, label: '传感器管理' },
            ] },
          ]}
          onClick={({ key }) => navigate(key)}
          style={{ marginTop: 8 }}
        />
      </Sider>
      <Layout style={{ marginLeft: 180, transition: 'margin-left 0.2s' }}>
        <Content style={{ overflow: 'auto', height: '100vh' }}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/alerts" element={<Alerts />} />
            <Route path="/radar" element={<Radar />} />
            <Route path="/devices" element={<Devices />} />
            <Route path="/devices/:id" element={<DeviceDetail />} />
            <Route path="/ble" element={<BLEDevices />} />
            <Route path="/cellular" element={<CellTowers />} />
            <Route path="/timeline" element={<Timeline />} />
            <Route path="/sensors" element={<SensorManagement />} />
          </Routes>
        </Content>
      </Layout>
    </Layout>
  );
}

export default function App() {
  return (
    <ConfigProvider theme={{ algorithm: theme.defaultAlgorithm }}>
      <BrowserRouter>
        <AppLayout />
      </BrowserRouter>
    </ConfigProvider>
  );
}
