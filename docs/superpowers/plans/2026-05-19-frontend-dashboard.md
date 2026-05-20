# Feature: WiFi 监控仪表盘前端实现 (React + AntDesign + TypeScript)

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 构建完整的 WiFi 空气传感器监控仪表盘，包括后端 REST API + WebSocket 实时推送，以及 React + AntDesign + TypeScript 前端，展示设备检测、WiFi AP、信标包流和设备-AP 关联。

**Architecture:** Go Sensor → Flask API (REST + SocketIO) → PostgreSQL + Redis → React 前端 (AntDesign + ECharts + WebSocket)。前端 REST 获取历史数据，WSS 接收实时推送。

**Tech Stack:** React 19, AntDesign 5, TypeScript 5, Vite 6, ECharts 5, Flask-SocketIO 5, flask-cors 4, socket.io-client 4

**Scope:** Large

**Risk:** Medium

**Risks:**
- Task 1 替换 app.py mock 端点 → 缓解：新增 /api/health 健康检查
- Task 4 WebSocket 依赖 Task 1 SocketIO 服务端 → 缓解：严格按序执行

**Autonomy Level:** Full

---

### Task 1: 构建后端 REST API + WebSocket

**Depends on:** None
**Files:**
- Modify: `stranger-air-sensor-api/src/api/app.py`
- Create: `stranger-air-sensor-api/src/api/routes.py`
- Create: `stranger-air-sensor-api/src/api/ws.py`
- Modify: `stranger-air-sensor-api/requirements.txt`

- [ ] **Step 1: 安装 flask-cors 和 flask-socketio**
Run: `pip3 install flask-cors==4.0.1 flask-socketio==5.3.6 -q`
Expected: Exit code 0

- [ ] **Step 2: 添加依赖到 requirements.txt**

```text
flask-cors==4.0.1
flask-socketio==5.3.6
```

- [ ] **Step 3: 创建 REST API 路由 — routes.py**

```python
# stranger-air-sensor-api/src/api/routes.py
from flask import jsonify, request
from sqlalchemy import desc, func

from src.db.device_database import get_session
from src.models import Device, Wifi, BeaconPackage, DeviceWifi


def register_routes(app):
    @app.route('/api/health', methods=['GET'])
    def health():
        return jsonify({'status': 'ok'})

    @app.route('/api/devices', methods=['GET'])
    def list_devices():
        limit = request.args.get('limit', 50, type=int)
        offset = request.args.get('offset', 0, type=int)
        session = next(get_session())
        try:
            devices = session.query(Device).order_by(desc(Device.update_time)).offset(offset).limit(limit).all()
            return jsonify([{
                'id': d.id,
                'mac_address': d.mac_address,
                'create_time': d.create_time.isoformat() if d.create_time else None,
                'update_time': d.update_time.isoformat() if d.update_time else None,
            } for d in devices])
        finally:
            session.close()

    @app.route('/api/devices/count', methods=['GET'])
    def count_devices():
        session = next(get_session())
        try:
            count = session.query(func.count(Device.id)).scalar()
            return jsonify({'count': count})
        finally:
            session.close()

    @app.route('/api/wifis', methods=['GET'])
    def list_wifis():
        limit = request.args.get('limit', 50, type=int)
        session = next(get_session())
        try:
            wifis = session.query(Wifi).order_by(desc(Wifi.last_active_time)).limit(limit).all()
            return jsonify([{
                'id': w.id,
                'ssid': w.ssid,
                'last_active_time': w.last_active_time.isoformat() if w.last_active_time else None,
                'create_time': w.create_time.isoformat() if w.create_time else None,
            } for w in wifis])
        finally:
            session.close()

    @app.route('/api/beacons', methods=['GET'])
    def list_beacons():
        limit = request.args.get('limit', 100, type=int)
        session = next(get_session())
        try:
            beacons = session.query(BeaconPackage).order_by(desc(BeaconPackage.create_time)).limit(limit).all()
            return jsonify([{
                'id': b.id,
                'ssid': b.ssid,
                'bssid': b.bssid,
                'capabilities': b.capabilities,
                'timestamp': b.timestamp,
                'beacon_interval': b.beacon_interval,
                'create_time': b.create_time.isoformat() if b.create_time else None,
            } for b in beacons])
        finally:
            session.close()

    @app.route('/api/associations', methods=['GET'])
    def list_associations():
        limit = request.args.get('limit', 50, type=int)
        session = next(get_session())
        try:
            assocs = session.query(DeviceWifi).order_by(desc(DeviceWifi.create_time)).limit(limit).all()
            result = []
            for a in assocs:
                device = session.query(Device).get(a.device_id)
                wifi = session.query(Wifi).get(a.wifi_id)
                result.append({
                    'id': a.id,
                    'device_mac': device.mac_address if device else None,
                    'wifi_ssid': wifi.ssid if wifi else None,
                    'create_time': a.create_time.isoformat() if a.create_time else None,
                })
            return jsonify(result)
        finally:
            session.close()

    @app.route('/api/stats', methods=['GET'])
    def stats():
        session = next(get_session())
        try:
            return jsonify({
                'device_count': session.query(func.count(Device.id)).scalar(),
                'wifi_count': session.query(func.count(Wifi.id)).scalar(),
                'beacon_count': session.query(func.count(BeaconPackage.id)).scalar(),
                'association_count': session.query(func.count(DeviceWifi.id)).scalar(),
            })
        finally:
            session.close()
```

- [ ] **Step 4: 创建 WebSocket 事件处理 — ws.py**

```python
# stranger-air-sensor-api/src/api/ws.py
import redis

from src.config import REDIS_URL


def register_socketio(socketio):
    @socketio.on('connect')
    def handle_connect():
        pass

    @socketio.on('disconnect')
    def handle_disconnect():
        pass

    @socketio.on('subscribe')
    def handle_subscribe(data):
        channels = data.get('channels', ['beacons', 'devices'])
        redis_client = redis.from_url(REDIS_URL)
        pubsub = redis_client.pubsub()
        pubsub.subscribe(*channels)

        def redis_listener():
            for message in pubsub.listen():
                if message['type'] == 'message':
                    channel = message['channel']
                    if isinstance(channel, bytes):
                        channel = channel.decode()
                    payload = message['data']
                    if isinstance(payload, bytes):
                        payload = payload.decode()
                    socketio.emit(f'ws:{channel}', payload)

        socketio.start_background_task(redis_listener)
```

- [ ] **Step 5: 重写 app.py — 注册路由 + CORS + SocketIO**

```python
# stranger-air-sensor-api/src/api/app.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from flask import Flask
from flask_cors import CORS
from flask_socketio import SocketIO

from src.api.routes import register_routes
from src.api.ws import register_socketio

app = Flask(__name__)
CORS(app, resources={r"/api/*": {"origins": "*"}})
socketio = SocketIO(app, cors_allowed_origins="*", async_mode="threading")

register_routes(app)
register_socketio(socketio)

if __name__ == '__main__':
    socketio.run(app, debug=True, host='0.0.0.0', port=5000)
```

- [ ] **Step 6: 验证 API 模块可导入**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && python3 -c "from src.api.app import app, socketio; print('App:', app.name, 'SocketIO:', type(socketio).__name__)" && python3 -c "from src.api.routes import register_routes; print('Routes OK')" && python3 -c "from src.api.ws import register_socketio; print('WS OK')"`
Expected: Exit code 0, output contains "App:", "Routes OK", "WS OK"

- [ ] **Step 7: 提交**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/api/app.py stranger-air-sensor-api/src/api/routes.py stranger-air-sensor-api/src/api/ws.py stranger-air-sensor-api/requirements.txt && git commit -m "feat(api): add REST endpoints and WebSocket for devices/wifis/beacons/associations"`

---

### Task 2: 初始化 React + AntDesign + TypeScript 前端项目

**Depends on:** None
**Files:**
- Create: `stranger-air-sensor-web/` (整个前端项目)

- [ ] **Step 1: 创建 Vite + React + TypeScript 项目**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor && npm create vite@latest stranger-air-sensor-web -- --template react-ts`
Expected: Exit code 0, stranger-air-sensor-web/ exists

- [ ] **Step 2: 安装核心依赖**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npm install antd @ant-design/icons echarts echarts-for-react react-router-dom socket.io-client dayjs`
Expected: Exit code: 0

- [ ] **Step 3: 创建项目目录结构**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && mkdir -p src/{api,components,pages,hooks,types,styles,utils}`
Expected: Exit code: 0

- [ ] **Step 4: 创建类型定义 — src/types/index.ts**

```typescript
export interface Device {
  id: number;
  mac_address: string;
  create_time: string | null;
  update_time: string | null;
}

export interface Wifi {
  id: number;
  ssid: string;
  last_active_time: string | null;
  create_time: string | null;
}

export interface BeaconPackage {
  id: number;
  ssid: string | null;
  bssid: string;
  capabilities: string | null;
  timestamp: number | null;
  beacon_interval: number | null;
  create_time: string | null;
}

export interface Association {
  id: number;
  device_mac: string | null;
  wifi_ssid: string | null;
  create_time: string | null;
}

export interface Stats {
  device_count: number;
  wifi_count: number;
  beacon_count: number;
  association_count: number;
}
```

- [ ] **Step 5: 创建 API 客户端 — src/api/client.ts**

```typescript
import type { Device, Wifi, BeaconPackage, Association, Stats } from '../types';

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

async function fetchJSON<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export const api = {
  stats: () => fetchJSON<Stats>('/api/stats'),
  devices: (limit = 50) => fetchJSON<Device[]>(`/api/devices?limit=${limit}`),
  wifis: (limit = 50) => fetchJSON<Wifi[]>(`/api/wifis?limit=${limit}`),
  beacons: (limit = 100) => fetchJSON<BeaconPackage[]>(`/api/beacons?limit=${limit}`),
  associations: (limit = 50) => fetchJSON<Association[]>(`/api/associations?limit=${limit}`),
};
```

- [ ] **Step 6: 创建 WebSocket Hook — src/hooks/useWebSocket.ts**

```typescript
import { useEffect, useRef, useCallback, useState } from 'react';
import { io, Socket } from 'socket.io-client';

const WS_URL = import.meta.env.VITE_WS_URL || 'http://localhost:5000';

interface WsMessage {
  channel: string;
  data: unknown;
}

export function useWebSocket(channels: string[] = ['beacons', 'devices']) {
  const socketRef = useRef<Socket | null>(null);
  const [messages, setMessages] = useState<WsMessage[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const socket = io(WS_URL, { transports: ['websocket'] });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('subscribe', { channels });
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', () => setConnected(false));

    channels.forEach((ch) => {
      socket.on(`ws:${ch}`, (data: unknown) => {
        setMessages((prev) => [...prev.slice(-99), { channel: ch, data }]);
      });
    });

    return () => { socket.disconnect(); };
  }, [channels.join(',')]);

  const clear = useCallback(() => setMessages([]), []);

  return { messages, connected, clear };
}
```

- [ ] **Step 7: 验证前端项目可构建**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx tsc --noEmit 2>&1 | head -5`
Expected: Exit code 0 (or only App.css/App.tsx import warnings from template)

- [ ] **Step 8: 提交**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-web/ && git commit -m "feat(web): scaffold React + AntDesign + TypeScript frontend with API client and WebSocket hook"`

---

### Task 3: 构建仪表盘核心页面 — 统计卡片 + 设备列表 + WiFi 列表 + 信标流

**Depends on:** Task 2
**Files:**
- Create: `stranger-air-sensor-web/src/pages/Dashboard.tsx`
- Create: `stranger-air-sensor-web/src/components/StatsCards.tsx`
- Create: `stranger-air-sensor-web/src/components/DeviceTable.tsx`
- Create: `stranger-air-sensor-web/src/components/WifiTable.tsx`
- Create: `stranger-air-sensor-web/src/components/BeaconStream.tsx`
- Create: `stranger-air-sensor-web/src/components/AssociationGraph.tsx`
- Modify: `stranger-air-sensor-web/src/App.tsx`
- Create: `stranger-air-sensor-web/src/styles/theme.css`

- [ ] **Step 1: 创建赛博朋克主题样式 — src/styles/theme.css**

```css
:root {
  --cyber-bg: #0a0a0f;
  --cyber-surface: #12121a;
  --cyber-border: #1a1a2e;
  --cyber-primary: #00f0ff;
  --cyber-secondary: #ff00aa;
  --cyber-accent: #7b2fff;
  --cyber-success: #00ff88;
  --cyber-warning: #ffaa00;
  --cyber-text: #e0e0e8;
  --cyber-muted: #6b6b80;
}

body {
  margin: 0;
  background: var(--cyber-bg);
  color: var(--cyber-text);
  font-family: -apple-system, 'JetBrains Mono', 'Fira Code', monospace;
}

.ant-card {
  background: var(--cyber-surface) !important;
  border-color: var(--cyber-border) !important;
  border-radius: 8px !important;
}

.ant-table {
  background: var(--cyber-surface) !important;
  color: var(--cyber-text) !important;
}

.ant-table-thead > tr > th {
  background: var(--cyber-border) !important;
  color: var(--cyber-primary) !important;
  border-bottom: 1px solid var(--cyber-primary) !important;
}

.ant-table-tbody > tr > td {
  border-bottom: 1px solid var(--cyber-border) !important;
}

.ant-table-tbody > tr:hover > td {
  background: rgba(0, 240, 255, 0.05) !important;
}

.ant-layout {
  background: var(--cyber-bg) !important;
}

.ant-layout-sider {
  background: var(--cyber-surface) !important;
  border-right: 1px solid var(--cyber-border) !important;
}

.ant-menu {
  background: var(--cyber-surface) !important;
  color: var(--cyber-text) !important;
}

.ant-menu-item-selected {
  color: var(--cyber-primary) !important;
  background: rgba(0, 240, 255, 0.1) !important;
}

.neon-text {
  color: var(--cyber-primary);
  text-shadow: 0 0 7px var(--cyber-primary), 0 0 20px rgba(0, 240, 255, 0.3);
}

.neon-border {
  border: 1px solid var(--cyber-primary);
  box-shadow: 0 0 5px rgba(0, 240, 255, 0.3), inset 0 0 5px rgba(0, 240, 255, 0.1);
}

.stat-value {
  font-size: 32px;
  font-weight: 700;
  color: var(--cyber-primary);
  text-shadow: 0 0 10px rgba(0, 240, 255, 0.5);
  font-family: 'JetBrains Mono', monospace;
}

.beacon-stream {
  font-family: 'JetBrains Mono', 'Fira Code', monospace;
  font-size: 12px;
  line-height: 1.6;
  color: var(--cyber-success);
  background: #080810;
  padding: 12px;
  border-radius: 6px;
  border: 1px solid var(--cyber-border);
  max-height: 400px;
  overflow-y: auto;
}

.beacon-stream::-webkit-scrollbar {
  width: 4px;
}

.beacon-stream::-webkit-scrollbar-thumb {
  background: var(--cyber-primary);
  border-radius: 2px;
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.status-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  margin-right: 8px;
}

.status-dot.online {
  background: var(--cyber-success);
  box-shadow: 0 0 6px var(--cyber-success);
  animation: pulse 2s infinite;
}

.status-dot.offline {
  background: var(--cyber-muted);
}
```

- [ ] **Step 2: 创建统计卡片组件 — src/components/StatsCards.tsx**

```typescript
import { Card, Col, Row, Statistic } from 'antd';
import {
  DesktopOutlined,
  WifiOutlined,
  ThunderboltOutlined,
  LinkOutlined,
} from '@ant-design/icons';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Stats } from '../types';

const iconMap = {
  device_count: <DesktopOutlined />,
  wifi_count: <WifiOutlined />,
  beacon_count: <ThunderboltOutlined />,
  association_count: <LinkOutlined />,
};

const colorMap = {
  device_count: '#00f0ff',
  wifi_count: '#7b2fff',
  beacon_count: '#ff00aa',
  association_count: '#00ff88',
};

const labelMap = {
  device_count: '检测设备',
  wifi_count: 'WiFi AP',
  beacon_count: '信标包',
  association_count: '关联数',
};

export default function StatsCards() {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    api.stats().then(setStats).catch(() => {});
    const timer = setInterval(() => api.stats().then(setStats).catch(() => {}), 10000);
    return () => clearInterval(timer);
  }, []);

  const keys = Object.keys(labelMap) as (keyof Stats)[];

  return (
    <Row gutter={[16, 16]}>
      {keys.map((key) => (
        <Col xs={12} sm={12} md={6} key={key}>
          <Card className="neon-border" style={{ textAlign: 'center' }}>
            <Statistic
              title={<span style={{ color: '#6b6b80' }}>{labelMap[key]}</span>}
              value={stats?.[key] ?? '-'}
              prefix={<span style={{ color: colorMap[key] }}>{iconMap[key]}</span>}
              valueStyle={{ color: colorMap[key], fontSize: 28, fontFamily: 'JetBrains Mono, monospace' }}
            />
          </Card>
        </Col>
      ))}
    </Row>
  );
}
```

- [ ] **Step 3: 创建设备列表组件 — src/components/DeviceTable.tsx**

```typescript
import { Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Device } from '../types';
import dayjs from 'dayjs';

const columns: ColumnsType<Device> = [
  {
    title: 'MAC 地址',
    dataIndex: 'mac_address',
    key: 'mac_address',
    render: (mac: string) => <Tag color="cyan" style={{ fontFamily: 'monospace' }}>{mac}</Tag>,
  },
  {
    title: '首次发现',
    dataIndex: 'create_time',
    key: 'create_time',
    render: (t: string | null) => t ? dayjs(t).format('MM-DD HH:mm:ss') : '-',
  },
  {
    title: '最近活动',
    dataIndex: 'update_time',
    key: 'update_time',
    render: (t: string | null) => t ? dayjs(t).format('MM-DD HH:mm:ss') : '-',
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
      pagination={{ pageSize: 10, size: 'small' }}
      size="small"
    />
  );
}
```

- [ ] **Step 4: 创建 WiFi 列表组件 — src/components/WifiTable.tsx**

```typescript
import { Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Wifi } from '../types';
import dayjs from 'dayjs';

const columns: ColumnsType<Wifi> = [
  {
    title: 'SSID',
    dataIndex: 'ssid',
    key: 'ssid',
    render: (ssid: string) => <Tag color="purple">{ssid}</Tag>,
  },
  {
    title: '最近活跃',
    dataIndex: 'last_active_time',
    key: 'last_active_time',
    render: (t: string | null) => t ? dayjs(t).format('MM-DD HH:mm:ss') : '-',
  },
];

export default function WifiTable() {
  const [wifis, setWifis] = useState<Wifi[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.wifis().then(setWifis).catch(() => {}).finally(() => setLoading(false));
    const timer = setInterval(() => api.wifis().then(setWifis).catch(() => {}), 15000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Table
      dataSource={wifis}
      columns={columns}
      rowKey="id"
      loading={loading}
      pagination={{ pageSize: 10, size: 'small' }}
      size="small"
    />
  );
}
```

- [ ] **Step 5: 创建信标流组件 — src/components/BeaconStream.tsx**

```typescript
import { useEffect, useState, useRef } from 'react';
import { Badge } from 'antd';
import { api } from '../api/client';
import { useWebSocket } from '../hooks/useWebSocket';
import type { BeaconPackage } from '../types';
import dayjs from 'dayjs';

export default function BeaconStream() {
  const [beacons, setBeacons] = useState<BeaconPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const { messages, connected } = useWebSocket(['beacons']);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.beacons().then(setBeacons).catch(() => {}).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const beaconMsgs = messages.filter((m) => m.channel === 'beacons');
    if (beaconMsgs.length === 0) return;
    const latest = beaconMsgs[beaconMsgs.length - 1];
    try {
      const parsed = JSON.parse(latest.data as string) as BeaconPackage;
      setBeacons((prev) => [parsed, ...prev].slice(0, 200));
    } catch { /* ignore parse errors */ }
  }, [messages]);

  useEffect(() => {
    containerRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [beacons]);

  return (
    <div>
      <div style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
        <Badge status={connected ? 'success' : 'default'} />
        <span style={{ color: '#6b6b80', fontSize: 12 }}>
          {connected ? '实时连接' : '离线'} | {beacons.length} 条记录
        </span>
      </div>
      <div ref={containerRef} className="beacon-stream">
        {beacons.map((b) => (
          <div key={b.id}>
            <span style={{ color: '#6b6b80' }}>[{b.create_time ? dayjs(b.create_time).format('HH:mm:ss.SSS') : '???'}]</span>
            {' BEACON >> '}
            <span style={{ color: '#00f0ff' }}>{b.bssid}</span>
            {' | SSID: '}
            <span style={{ color: '#7b2fff' }}>"{b.ssid || '-'}"</span>
            {' | CAP: '}
            <span style={{ color: '#ff00aa' }}>{b.capabilities || '-'}</span>
            {' | INT: '}
            <span>{b.beacon_interval ?? '-'}ms</span>
          </div>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 6: 创建关联图组件 — src/components/AssociationGraph.tsx**

```typescript
import { Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { Association } from '../types';
import dayjs from 'dayjs';

const columns: ColumnsType<Association> = [
  {
    title: '设备 MAC',
    dataIndex: 'device_mac',
    key: 'device_mac',
    render: (mac: string | null) => <Tag color="cyan" style={{ fontFamily: 'monospace' }}>{mac || '-'}</Tag>,
  },
  {
    title: 'WiFi SSID',
    dataIndex: 'wifi_ssid',
    key: 'wifi_ssid',
    render: (ssid: string | null) => <Tag color="purple">{ssid || '-'}</Tag>,
  },
  {
    title: '关联时间',
    dataIndex: 'create_time',
    key: 'create_time',
    render: (t: string | null) => t ? dayjs(t).format('MM-DD HH:mm:ss') : '-',
  },
];

export default function AssociationGraph() {
  const [data, setData] = useState<Association[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.associations().then(setData).catch(() => {}).finally(() => setLoading(false));
    const timer = setInterval(() => api.associations().then(setData).catch(() => {}), 15000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Table
      dataSource={data}
      columns={columns}
      rowKey="id"
      loading={loading}
      pagination={{ pageSize: 10, size: 'small' }}
      size="small"
    />
  );
}
```

- [ ] **Step 7: 创建仪表盘页面 — src/pages/Dashboard.tsx**

```typescript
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
```

- [ ] **Step 8: 重写 App.tsx — 布局 + 路由 + 主题**

```typescript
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
```

- [ ] **Step 9: 创建 .env 配置**

```text
VITE_API_URL=http://localhost:5000
VITE_WS_URL=http://localhost:5000
```

- [ ] **Step 10: 验证前端构建**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx tsc --noEmit 2>&1 | tail -5 && npm run build 2>&1 | tail -5`
Expected: Exit code 0, no errors

- [ ] **Step 11: 提交**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-web/ && git commit -m "feat(web): add dashboard with stats cards, device/wifi tables, beacon stream, and associations"`

---

### Task 4: Docker + k8s 配置更新 — 前端服务部署

**Depends on:** Task 3
**Files:**
- Create: `stranger-air-sensor-web/Dockerfile`
- Create: `stranger-air-sensor-web/nginx.conf`
- Create: `k8s/web-deployment.yaml`
- Modify: `k8s/ingressroute.yaml`（添加前端路由）

- [ ] **Step 1: 创建 Nginx 配置 — nginx.conf**

```nginx
server {
    listen 80;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location /api/ {
        proxy_pass http://stranger-air-sensor-service:5000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }

    location /socket.io/ {
        proxy_pass http://stranger-air-sensor-service:5000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

- [ ] **Step 2: 创建 Dockerfile**

```dockerfile
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
```

- [ ] **Step 3: 创建 k8s 前端部署 — k8s/web-deployment.yaml**

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: stranger-air-sensor-web
  namespace: stranger-air-sensor
spec:
  replicas: 1
  selector:
    matchLabels:
      app: stranger-air-sensor-web
  template:
    metadata:
      labels:
        app: stranger-air-sensor-web
    spec:
      containers:
        - name: web
          image: stranger-air-sensor-web:latest
          ports:
            - containerPort: 80
          resources:
            limits:
              memory: "128Mi"
              cpu: "200m"
---
apiVersion: v1
kind: Service
metadata:
  name: stranger-air-sensor-web-service
  namespace: stranger-air-sensor
spec:
  selector:
    app: stranger-air-sensor-web
  ports:
    - port: 80
      targetPort: 80
```

- [ ] **Step 4: 更新 IngressRoute — 添加前端路由**

在 `k8s/ingressroute.yaml` 的 routes 中添加前端路由（优先匹配 /api/ 和 /socket.io/，其余走前端）：

```yaml
- match: PathPrefix(`/api/`) || PathPrefix(`/socket.io/`)
  kind: Rule
  services:
    - name: stranger-air-sensor-service
      port: 5000
- match: PathPrefix(`/`)
  kind: Rule
  services:
    - name: stranger-air-sensor-web-service
      port: 80
```

- [ ] **Step 5: 验证 k8s YAML 语法**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor && python3 -c "import yaml; yaml.safe_load(open('k8s/web-deployment.yaml')); print('OK')"`
Expected: Exit code 0

- [ ] **Step 6: 提交**
Run: `cd /Users/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-web/Dockerfile stranger-air-sensor-web/nginx.conf k8s/web-deployment.yaml k8s/ingressroute.yaml && git commit -m "feat(infra): add frontend Dockerfile, nginx config, and k8s deployment for web service"`