# Timeline Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 新增"时间线"导航菜单和对应页面，展示设备的来访/离开时间线：谁来了、谁走了、什么时间来的、待了多久，以时间轴方式呈现。

**Architecture:** 后端已有 `/api/timeline` 接口（返回 device_mac、first_seen、last_seen、duration_seconds、is_online、connected_wifis），前端新增 Timeline 页面消费该接口，用 Ant Design Timeline 组件 + 自定义卡片展示每个设备的来访记录，支持实时刷新和筛选。

**Tech Stack:** React 19, Ant Design 6, TypeScript 5, dayjs, Socket.IO client, Vite 7

**Scope:** Medium
**Risk:** Low
**Risks:**
- Task 2 修改共享的 types/index.ts 和 api/client.ts → 缓解：仅新增，不修改现有类型
- Task 4 修改 App.tsx 路由和菜单 → 缓解：仅追加，不改现有路由

**Autonomy Level:** Full

---

### Task 1: 新增 Timeline 类型定义

**Depends on:** None
**Files:**
- Modify: `stranger-air-sensor-web/src/types/index.ts:37`（在文件末尾追加）

- [ ] **Step 1: 在 types/index.ts 末尾追加 TimelineEvent 接口**

文件: `stranger-air-sensor-web/src/types/index.ts:37`（在 Stats 接口之后追加）

```typescript
export interface TimelineEvent {
  device_mac: string;
  first_seen: string | null;
  last_seen: string | null;
  duration_seconds: number;
  is_online: boolean;
  connected_wifis: string[];
}
```

- [ ] **Step 2: 验证 TypeScript 编译**
Run: `cd stranger-air-sensor-web && npx tsc --noEmit`
Expected:
  - Exit code: 0
  - Output does NOT contain: "error TS"

- [ ] **Step 3: 质量门禁检查**
Run: `cd stranger-air-sensor-web && npx tsc --noEmit`
Expected:
  - Exit code: 0
  - 无遗留 console.log / TODO / dead code
  - 无反模式（对照交付反模式清单扫描）

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-web/src/types/index.ts && git commit -m "feat(web): add TimelineEvent type definition"`

---

### Task 2: 扩展 API Client 支持 timeline 端点

**Depends on:** Task 1
**Files:**
- Modify: `stranger-air-sensor-web/src/api/client.ts:11-17`（在现有 api 方法之后追加）

- [ ] **Step 1: 在 api/client.ts 中追加 timeline 方法**

文件: `stranger-air-sensor-web/src/api/client.ts:11-17`（在 associations 方法之后追加）

```typescript
  timeline: (limit = 100): Promise<TimelineEvent[]> =>
    fetchJSON<TimelineEvent[]>(`/api/timeline?limit=${limit}`),
```

同步修改文件顶部的 import，在现有类型导入中追加 `TimelineEvent`：

文件: `stranger-air-sensor-web/src/api/client.ts:1`（替换 import 行）

```typescript
import type { Stats, Device, Wifi, BeaconPackage, Association, TimelineEvent } from '../types';
```

- [ ] **Step 2: 验证 TypeScript 编译**
Run: `cd stranger-air-sensor-web && npx tsc --noEmit`
Expected:
  - Exit code: 0
  - Output does NOT contain: "error TS"

- [ ] **Step 3: 质量门禁检查**
Run: `cd stranger-air-sensor-web && npx tsc --noEmit`
Expected:
  - Exit code: 0
  - 无遗留 debug 语句
  - 无 TODO/FIXME
  - 无未使用 import

- [ ] **Step 4: 提交**
Run: `git add stranger-air-sensor-web/src/api/client.ts && git commit -m "feat(web): add timeline API endpoint to client"`

---

### Task 3: 创建 Timeline 页面和 TimelineView 组件

**Depends on:** Task 2
**Files:**
- Create: `stranger-air-sensor-web/src/components/TimelineView.tsx`
- Create: `stranger-air-sensor-web/src/pages/Timeline.tsx`

- [ ] **Step 1: 创建 TimelineView 组件 — 时间线核心展示组件**

```typescript
import { useEffect, useState } from 'react';
import { Timeline, Card, Tag, Space, Badge, Segmented, Empty, Spin } from 'antd';
import {
  LoginOutlined,
  LogoutOutlined,
  ClockCircleOutlined,
  WifiOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/zh-cn';
import { api } from '../api/client';
import type { TimelineEvent } from '../types';

dayjs.extend(duration);
dayjs.extend(relativeTime);
dayjs.locale('zh-cn');

type FilterMode = 'all' | 'online' | 'offline';

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}秒`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}分${Math.round(seconds % 60)}秒`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}时${m}分`;
}

export default function TimelineView() {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterMode>('all');

  const fetchData = async () => {
    try {
      const data = await api.timeline(200);
      setEvents(data);
    } catch {
      // silently ignore fetch errors
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 15000);
    return () => clearInterval(interval);
  }, []);

  const filtered = events.filter((e) => {
    if (filter === 'online') return e.is_online;
    if (filter === 'offline') return !e.is_online;
    return true;
  });

  const onlineCount = events.filter((e) => e.is_online).length;
  const offlineCount = events.length - onlineCount;

  if (loading) {
    return (
      <div style={{ textAlign: 'center', padding: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  return (
    <div>
      <Card
        size="small"
        style={{ marginBottom: 16, background: 'var(--cyber-surface)', border: '1px solid var(--cyber-border)' }}
      >
        <Space size="large" wrap>
          <Space>
            <Badge color="#00e676" />
            <span style={{ color: 'var(--cyber-text-dim)', fontSize: 13 }}>在线 {onlineCount}</span>
          </Space>
          <Space>
            <Badge color="#ff2d78" />
            <span style={{ color: 'var(--cyber-text-dim)', fontSize: 13 }}>离线 {offlineCount}</span>
          </Space>
          <Space>
            <ClockCircleOutlined style={{ color: 'var(--cyber-primary)' }} />
            <span style={{ color: 'var(--cyber-text-dim)', fontSize: 13 }}>总计 {events.length}</span>
          </Space>
        </Space>
      </Card>

      <Segmented
        value={filter}
        onChange={(v) => setFilter(v as FilterMode)}
        options={[
          { label: '全部', value: 'all' },
          { label: `在线 (${onlineCount})`, value: 'online' },
          { label: `离线 (${offlineCount})`, value: 'offline' },
        ]}
        style={{ marginBottom: 20, background: 'var(--cyber-surface)' }}
      />

      {filtered.length === 0 ? (
        <Empty
          description="暂无时间线数据"
          style={{ marginTop: 60 }}
        />
      ) : (
        <Timeline
          mode="left"
          items={filtered.map((event) => ({
            color: event.is_online ? '#00e676' : '#ff2d78',
            dot: event.is_online ? (
              <LoginOutlined style={{ fontSize: 16, color: '#00e676' }} />
            ) : (
              <LogoutOutlined style={{ fontSize: 16, color: '#ff2d78' }} />
            ),
            children: (
              <Card
                size="small"
                style={{
                  background: 'var(--cyber-surface)',
                  border: `1px solid ${event.is_online ? 'rgba(0,230,118,0.2)' : 'rgba(255,45,120,0.2)'}`,
                  borderRadius: 8,
                  marginBottom: 4,
                }}
                styles={{ body: { padding: '12px 16px' } }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <Space size="middle" wrap>
                    <Tag
                      color={event.is_online ? '#00e676' : '#ff2d78'}
                      style={{ fontFamily: 'var(--cyber-mono)', fontSize: 12, margin: 0 }}
                    >
                      {event.device_mac}
                    </Tag>
                    <Badge
                      status={event.is_online ? 'success' : 'error'}
                      text={
                        <span style={{ color: event.is_online ? '#00e676' : '#ff2d78)', fontSize: 12 }}>
                          {event.is_online ? '在线' : '离线'}
                        </span>
                      }
                    />
                  </Space>
                  <span style={{ color: 'var(--cyber-primary)', fontFamily: 'var(--cyber-mono)', fontSize: 12 }}>
                    {formatDuration(event.duration_seconds)}
                  </span>
                </div>
                <div style={{ marginTop: 8, display: 'flex', gap: 24, flexWrap: 'wrap', fontSize: 12, color: 'var(--cyber-text-dim)' }}>
                  <span>
                    到达 {event.first_seen ? dayjs(event.first_seen).format('MM-DD HH:mm:ss') : '--'}
                  </span>
                  <span>
                    最后活动 {event.last_seen ? dayjs(event.last_seen).fromNow() : '--'}
                  </span>
                </div>
                {event.connected_wifis.length > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <Space size={4} wrap>
                      <WifiOutlined style={{ color: 'var(--cyber-accent)', fontSize: 11 }} />
                      {event.connected_wifis.map((ssid) => (
                        <Tag
                          key={ssid}
                          color="#7c4dff"
                          style={{ fontSize: 11, margin: 0 }}
                        >
                          {ssid}
                        </Tag>
                      ))}
                    </Space>
                  </div>
                )}
              </Card>
            ),
          }))}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 2: 创建 Timeline 页面 — 包装 TimelineView 并添加页面标题**

```typescript
import { RadarChartOutlined } from '@ant-design/icons';
import TimelineView from '../components/TimelineView';

export default function Timeline() {
  return (
    <div style={{ padding: '24px 28px' }}>
      <div style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <RadarChartOutlined style={{ fontSize: 28, color: 'var(--cyber-primary)' }} />
          <div>
            <h2 style={{ margin: 0, fontSize: 22, color: 'var(--cyber-text)', fontFamily: 'var(--cyber-mono)' }}>
              Stranger Air Sensor
            </h2>
            <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12, letterSpacing: 2 }}>
              设备来访时间线 / DEVICE TIMELINE
            </span>
          </div>
        </div>
      </div>
      <TimelineView />
    </div>
  );
}
```

- [ ] **Step 3: 验证 TypeScript 编译**
Run: `cd stranger-air-sensor-web && npx tsc --noEmit`
Expected:
  - Exit code: 0
  - Output does NOT contain: "error TS"

- [ ] **Step 4: 质量门禁检查**
Run: `cd stranger-air-sensor-web && npx tsc --noEmit`
Expected:
  - Exit code: 0
  - 无遗留 debug 语句
  - 无 TODO/FIXME
  - 无未使用 import
  - 无 any 类型逃逸

- [ ] **Step 5: 提交**
Run: `git add stranger-air-sensor-web/src/components/TimelineView.tsx stranger-air-sensor-web/src/pages/Timeline.tsx && git commit -m "feat(web): add Timeline page and TimelineView component"`

---

### Task 4: 集成路由和导航菜单

**Depends on:** Task 3
**Files:**
- Modify: `stranger-air-sensor-web/src/App.tsx:30`（菜单项数组）
- Modify: `stranger-air-sensor-web/src/App.tsx:37-39`（路由配置）

- [ ] **Step 1: 在 App.tsx 追加 Timeline 路由和菜单项**

文件: `stranger-air-sensor-web/src/App.tsx:1`（追加 import）

在现有 import 语句中追加 Timeline 页面和图标：

```typescript
import Timeline from './pages/Timeline';
import { FieldTimeOutlined } from '@ant-design/icons';
```

文件: `stranger-air-sensor-web/src/App.tsx:30`（在现有菜单项之后追加）

现有菜单项数组只有一个 `{ key: '/', icon: <DashboardOutlined />, label: '仪表盘' }`，在其后追加：

```typescript
          { key: '/timeline', icon: <FieldTimeOutlined />, label: '时间线' },
```

文件: `stranger-air-sensor-web/src/App.tsx:37-39`（在现有路由之后追加）

现有路由只有 `<Route path="/" element={<Dashboard />} />`，在其后追加：

```typescript
              <Route path="/timeline" element={<Timeline />} />
```

- [ ] **Step 2: 验证 TypeScript 编译**
Run: `cd stranger-air-sensor-web && npx tsc --noEmit`
Expected:
  - Exit code: 0
  - Output does NOT contain: "error TS"

- [ ] **Step 3: 验证开发服务器正常运行**
Run: `cd stranger-air-sensor-web && npx vite build --mode development 2>&1 | tail -5`
Expected:
  - Exit code: 0
  - Output contains: "built in"

- [ ] **Step 4: 质量门禁检查**
Run: `cd stranger-air-sensor-web && npx tsc --noEmit`
Expected:
  - Exit code: 0
  - 无遗留 debug 语句
  - 无 TODO/FIXME
  - 无未使用 import
  - 现有 Dashboard 页面路由和菜单未受影响

- [ ] **Step 5: 提交**
Run: `git add stranger-air-sensor-web/src/App.tsx && git commit -m "feat(web): add Timeline route and navigation menu item"`
