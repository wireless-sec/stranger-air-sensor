import { ConfigProvider, theme, Layout, Menu } from 'antd';
import { DashboardOutlined } from '@ant-design/icons';
import { BrowserRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import Dashboard from './pages/Dashboard';
import './styles/theme.css';

const { Sider, Content } = Layout;

function AppLayout() {
  const navigate = useNavigate();
  const location = useLocation();

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider width={200} breakpoint="lg" collapsedWidth={0}>
        <div style={{ padding: '16px 24px', borderBottom: '1px solid var(--cyber-border)' }}>
          <span className="neon-text" style={{ fontSize: 16, fontWeight: 700 }}>SAS</span>
        </div>
        <Menu
          mode="inline"
          selectedKeys={[location.pathname]}
          items={[{ key: '/', icon: <DashboardOutlined />, label: '仪表盘' }]}
          onClick={({ key }) => navigate(key)}
        />
      </Sider>
      <Content>
        <Routes>
          <Route path="/" element={<Dashboard />} />
        </Routes>
      </Content>
    </Layout>
  );
}

export default function App() {
  return (
    <ConfigProvider theme={{ algorithm: theme.darkAlgorithm }}>
      <BrowserRouter>
        <AppLayout />
      </BrowserRouter>
    </ConfigProvider>
  );
}
