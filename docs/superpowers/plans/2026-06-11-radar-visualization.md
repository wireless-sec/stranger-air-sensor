# Device Radar Visualization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: `superpowers:subagent-driven-development`
> Steps use checkbox (`- [ ]`) syntax.

**Goal:** 在前端实现雷达扫描图可视化，以传感器为中心，将 WiFi 和 BLE 设备按信号强度分布在雷达上，实现实时扫描动画、设备分类着色、悬浮信息提示。

**Architecture:** Probe/BLE 信号强度（RSSI）存入 Device 模型 → `/api/radar` 端点汇总所有设备位置数据 → 前端 RadarView 组件用 Canvas 绘制雷达扫描图 + 设备光点（RSSI 反比映射距离，MAC 哈希确定角度）→ 新增雷达页面集成到导航。

**Tech Stack:** Python 3.12 / Flask / SQLAlchemy / Alembic / PostgreSQL (后端), React 19 / TypeScript / Canvas API / ECharts 6 (前端)

**Risks:**
- Task 1 给 Device 表加 nullable 列，线上执行安全（无数据丢失）
- RSSI 到距离的映射是近似值（受环境影响）→ 显示为"估算距离"
- Canvas 性能在设备数量 >100 时可能下降 → 限制最多显示 100 个设备

---

### Task 1: Backend — Add signal strength to Device model + radar API

**Depends on:** None
**Files:**
- Modify: `stranger-air-sensor-api/src/models/device.py:22` (add last_signal_strength)
- Create: `stranger-air-sensor-api/alembic/versions/006_add_device_signal_strength.py`
- Modify: `stranger-air-sensor-api/src/api/sensor_routes.py:114,122` (save signal on device upsert)
- Modify: `stranger-air-sensor-api/src/api/routes.py:38,83` (expose signal in device responses + add /api/radar)

- [ ] **Step 1: 添加 last_signal_strength 字段到 Device 模型**
文件: `stranger-air-sensor-api/src/models/device.py:22`（在 `cluster_id` 字段之后添加）

```python
# stranger-air-sensor-api/src/models/device.py
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from typing import Optional

from sqlalchemy import Integer, String, Boolean, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from src.models.base import Base, TimestampMixin


class Device(Base, TimestampMixin):
    """识别出的一个设备"""
    __tablename__ = "devices"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    mac_address: Mapped[str] = mapped_column(String(17), unique=True, nullable=False, index=True)
    is_known: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_random_mac: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    cluster_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("device_clusters.id"), nullable=True, index=True
    )
    last_signal_strength: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
```

- [ ] **Step 2: 创建 Alembic 迁移 006 — 给 devices 表添加 last_signal_strength 列**

```python
# stranger-air-sensor-api/alembic/versions/006_add_device_signal_strength.py
"""add last_signal_strength to devices

Revision ID: 006
Revises: 005
Create Date: 2026-06-11
"""
from alembic import op
import sqlalchemy as sa

revision = '006'
down_revision = '005'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('devices', sa.Column('last_signal_strength', sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column('devices', 'last_signal_strength')
```

- [ ] **Step 3: 修改 sensor_routes.py — 在 probe 上传时保存 signal_strength 到 Device**
文件: `stranger-air-sensor-api/src/api/sensor_routes.py:113-127`（替换 device upsert 区块）

```python
                device = session.query(Device).filter(
                    Device.mac_address == mac_address
                ).first()
                if device:
                    device.update_time = datetime.now()
                    if is_random != device.is_random_mac:
                        device.is_random_mac = is_random
                    signal = p.get('signal_strength')
                    if signal is not None:
                        device.last_signal_strength = signal
                else:
                    is_new_device = True
                    device = Device(
                        mac_address=mac_address,
                        is_random_mac=is_random,
                        is_known=False,
                        last_signal_strength=p.get('signal_strength'),
                    )
                    session.add(device)
                    session.flush()
```

- [ ] **Step 4: 修改 routes.py — 在设备列表和详情 API 中返回 signal_strength**
文件: `stranger-air-sensor-api/src/api/routes.py:38-53`（替换 list_devices 中的 result.append 块）

在 `list_devices` 函数的 result.append 中添加 `'last_signal_strength'` 字段：
在 `'is_random_mac'` 行之后添加一行 `'last_signal_strength': d.last_signal_strength,`

同样在 `get_device` 函数（约 line 83）的返回 dict 中也添加 `'last_signal_strength': d.last_signal_strength,`

- [ ] **Step 5: 添加 /api/radar 端点 — 返回所有设备的雷达位置数据**
文件: `stranger-air-sensor-api/src/api/routes.py`（在 stats 端点之前添加）

```python
    @app.route('/api/radar', methods=['GET'])
    def radar():
        """Return all devices with signal strength for radar visualization."""
        session = next(get_session())
        try:
            devices = session.query(Device).order_by(desc(Device.update_time)).limit(100).all()
            ble_devices = session.query(BLEDevice).order_by(desc(BLEDevice.update_time)).limit(50).all()
            result = []
            for d in devices:
                first_seen = d.create_time
                last_seen = d.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                result.append({
                    'id': d.id,
                    'mac_address': d.mac_address,
                    'type': 'wifi',
                    'is_known': d.is_known,
                    'is_random_mac': d.is_random_mac,
                    'cluster_id': d.cluster_id,
                    'signal_strength': d.last_signal_strength,
                    'is_online': (last_seen and duration < 3600),
                    'last_seen': last_seen.isoformat() if last_seen else None,
                })
            for b in ble_devices:
                first_seen = b.create_time
                last_seen = b.update_time
                duration = int((last_seen - first_seen).total_seconds()) if first_seen and last_seen else 0
                result.append({
                    'id': b.id,
                    'mac_address': b.mac_address,
                    'type': 'ble',
                    'name': b.name,
                    'is_known': b.is_known,
                    'is_random_mac': b.is_random_mac,
                    'signal_strength': b.last_signal_strength,
                    'is_online': (last_seen and duration < 3600),
                    'last_seen': last_seen.isoformat() if last_seen else None,
                })
            return jsonify(result)
        finally:
            session.close()
```

- [ ] **Step 6: 运行迁移并验证 API**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-api && source .venv/bin/activate && alembic upgrade head && curl -s http://localhost:48297/api/radar | python3 -m json.tool | head -20`
Expected:
  - Exit code: 0
  - Output contains `"type"` and `"signal_strength"` fields
  - No error output from alembic

- [ ] **Step 7: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-api/src/models/device.py stranger-air-sensor-api/alembic/versions/006_add_device_signal_strength.py stranger-air-sensor-api/src/api/sensor_routes.py stranger-air-sensor-api/src/api/routes.py && git commit -m "feat(api): add signal strength to Device model and radar endpoint"`

---

### Task 2: Frontend — Update types and API client for radar data

**Depends on:** Task 1
**Files:**
- Modify: `stranger-air-sensor-web/src/types/index.ts:1-15` (add signal field to Device + RadarDevice type)
- Modify: `stranger-air-sensor-web/src/api/client.ts` (add radar API method)

- [ ] **Step 1: 更新 Device 类型并添加 RadarDevice 类型**
文件: `stranger-air-sensor-web/src/types/index.ts:1-15`

在 Device interface 中 `cluster_id` 之后添加 `last_signal_strength`:

```typescript
export interface Device {
  id: number;
  mac_address: string;
  oui_prefix: string | null;
  is_known: boolean;
  is_random_mac: boolean;
  cluster_id: number | null;
  last_signal_strength: number | null;
  is_online: boolean;
  wifi_count: number;
  duration_seconds: number;
  first_seen: string | null;
  last_seen: string | null;
  create_time: string | null;
  update_time: string | null;
}
```

在文件末尾（DeviceClusterDetail interface 之后）添加 RadarDevice:

```typescript
export interface RadarDevice {
  id: number;
  mac_address: string;
  type: 'wifi' | 'ble';
  name?: string;
  is_known: boolean;
  is_random_mac: boolean;
  cluster_id?: number | null;
  signal_strength: number | null;
  is_online: boolean;
  last_seen: string | null;
}
```

- [ ] **Step 2: 添加 radar API 方法到 client.ts**
文件: `stranger-air-sensor-web/src/api/client.ts`

在 imports 行添加 `RadarDevice`:
```typescript
import type { Device, Wifi, BeaconPackage, Association, Stats, TimelineEvent, DeviceDetail, BLEDevice, DeviceCluster, DeviceClusterDetail, RadarDevice } from '../types';
```

在 `api` 对象中 clusters 部分之后添加:
```typescript
  // Radar
  radar: () => fetchJSON<RadarDevice[]>('/api/radar'),
```

- [ ] **Step 3: 验证 TypeScript 编译**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx tsc --noEmit 2>&1 | head -20`
Expected:
  - Exit code: 0
  - No error output

- [ ] **Step 4: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-web/src/types/index.ts stranger-air-sensor-web/src/api/client.ts && git commit -m "feat(web): add RadarDevice type and radar API method"`

---

### Task 3: Frontend — Create RadarView component with Canvas

**Depends on:** Task 2
**Files:**
- Create: `stranger-air-sensor-web/src/components/RadarView.tsx`

- [ ] **Step 1: 创建 RadarView 组件 — Canvas 雷达扫描图**

```typescript
// stranger-air-sensor-web/src/components/RadarView.tsx
import { useEffect, useRef, useState, useCallback } from 'react';
import { Tooltip as AntTooltip } from 'antd';
import { api } from '../api/client';
import type { RadarDevice } from '../types';

/** Convert RSSI (typically -30 to -90) to normalized distance 0..1 (0=close, 1=far) */
function rssiToDistance(rssi: number | null): number {
  if (rssi === null) return 0.7;
  const abs = Math.abs(rssi);
  const norm = (abs - 20) / 70; // -20dBm=very close, -90dBm=very far
  return Math.min(1, Math.max(0.05, norm));
}

/** Deterministic angle from MAC address */
function macToAngle(mac: string): number {
  let hash = 0;
  for (let i = 0; i < mac.length; i++) {
    hash = ((hash << 5) - hash) + mac.charCodeAt(i);
    hash |= 0;
  }
  return (Math.abs(hash) % 360) * (Math.PI / 180);
}

function getDeviceColor(dev: RadarDevice): string {
  if (dev.type === 'ble') return '#1890ff';
  if (dev.is_known) return '#52c41a';
  if (dev.is_random_mac) return '#fa8c16';
  return '#ff4d4f';
}

function getDeviceLabel(dev: RadarDevice): string {
  if (dev.type === 'ble') return 'BLE';
  if (dev.is_known) return '已知';
  if (dev.is_random_mac) return '随机MAC';
  return '陌生人';
}

interface HoveredDevice {
  device: RadarDevice;
  x: number;
  y: number;
}

export default function RadarView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);
  const angleRef = useRef(0);
  const [devices, setDevices] = useState<RadarDevice[]>([]);
  const [hovered, setHovered] = useState<HoveredDevice | null>(null);

  const fetchDevices = useCallback(() => {
    api.radar().then(setDevices).catch(() => {});
  }, []);

  useEffect(() => {
    fetchDevices();
    const timer = setInterval(fetchDevices, 5000);
    return () => clearInterval(timer);
  }, [fetchDevices]);

  // Main draw loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const size = Math.min(canvas.parentElement?.clientWidth || 600, 600);
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    ctx.scale(dpr, dpr);

    const cx = size / 2;
    const cy = size / 2;
    const maxR = size / 2 - 30;

    const draw = () => {
      ctx.clearRect(0, 0, size, size);

      // Background
      const bgGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR);
      bgGrad.addColorStop(0, 'rgba(22, 119, 255, 0.03)');
      bgGrad.addColorStop(1, 'rgba(22, 119, 255, 0.08)');
      ctx.fillStyle = bgGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
      ctx.fill();

      // Concentric rings
      const rings = [0.25, 0.5, 0.75, 1.0];
      rings.forEach((r) => {
        ctx.beginPath();
        ctx.arc(cx, cy, maxR * r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(22, 119, 255, 0.15)';
        ctx.lineWidth = 1;
        ctx.stroke();
      });

      // Ring labels
      ctx.font = '10px var(--cyber-mono), monospace';
      ctx.fillStyle = 'rgba(134, 144, 156, 0.6)';
      ctx.textAlign = 'center';
      const ringLabels = ['近', '中', '远', '极远'];
      rings.forEach((r, i) => {
        ctx.fillText(ringLabels[i], cx, cy - maxR * r + 14);
      });

      // Cross lines
      ctx.beginPath();
      ctx.moveTo(cx - maxR, cy);
      ctx.lineTo(cx + maxR, cy);
      ctx.moveTo(cx, cy - maxR);
      ctx.lineTo(cx, cy + maxR);
      ctx.strokeStyle = 'rgba(22, 119, 255, 0.1)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Sweep line
      const sweepAngle = angleRef.current;
      const sweepGrad = ctx.createConicalGradient
        ? null
        : (() => {
            // Fallback: draw sweep as a filled arc
            return null;
          })();

      // Sweep glow (arc trail)
      for (let i = 0; i < 30; i++) {
        const a = sweepAngle - (i * 0.02);
        const alpha = (30 - i) / 30 * 0.15;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, maxR, a - 0.02, a);
        ctx.closePath();
        ctx.fillStyle = `rgba(22, 119, 255, ${alpha})`;
        ctx.fill();
      }

      // Sweep line
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(
        cx + Math.cos(sweepAngle) * maxR,
        cy + Math.sin(sweepAngle) * maxR,
      );
      ctx.strokeStyle = 'rgba(22, 119, 255, 0.8)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Center dot
      ctx.beginPath();
      ctx.arc(cx, cy, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#1677ff';
      ctx.fill();

      // Center label
      ctx.font = 'bold 11px var(--cyber-mono), monospace';
      ctx.fillStyle = '#1677ff';
      ctx.textAlign = 'center';
      ctx.fillText('SENSOR', cx, cy + 16);

      // Device blips
      devices.forEach((dev) => {
        if (dev.signal_strength === null) return;
        const dist = rssiToDistance(dev.signal_strength);
        const angle = macToAngle(dev.mac_address);
        const r = dist * maxR;
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        const color = getDeviceColor(dev);
        const blipSize = dev.is_online ? 5 : 3;

        // Glow
        ctx.beginPath();
        ctx.arc(x, y, blipSize + 4, 0, Math.PI * 2);
        ctx.fillStyle = color.replace(')', ', 0.15)').replace('rgb', 'rgba').replace('#', '');
        // Simple glow using shadow
        ctx.shadowColor = color;
        ctx.shadowBlur = dev.is_online ? 12 : 4;
        ctx.beginPath();
        ctx.arc(x, y, blipSize, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.shadowBlur = 0;

        // MAC label (only for online or hovered)
        if (dev.is_online) {
          ctx.font = '9px var(--cyber-mono), monospace';
          ctx.fillStyle = color;
          ctx.textAlign = 'center';
          ctx.fillText(dev.mac_address.slice(-5), x, y - blipSize - 4);
        }
      });

      // Advance sweep
      angleRef.current += 0.015;
      animRef.current = requestAnimationFrame(draw);
    };

    animRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animRef.current);
  }, [devices]);

  // Handle mouse hover for tooltip
  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const size = rect.width;
    const cx = size / 2;
    const cy = size / 2;
    const maxR = size / 2 - 30;

    let found: HoveredDevice | null = null;
    for (const dev of devices) {
      if (dev.signal_strength === null) continue;
      const dist = rssiToDistance(dev.signal_strength);
      const angle = macToAngle(dev.mac_address);
      const x = cx + Math.cos(angle) * dist * maxR;
      const y = cy + Math.sin(angle) * dist * maxR;
      if (Math.hypot(mx - x, my - y) < 12) {
        found = { device: dev, x, y };
        break;
      }
    }
    setHovered(found);
    canvas.style.cursor = found ? 'pointer' : 'default';
  }, [devices]);

  const rssiToMeter = (rssi: number | null): string => {
    if (rssi === null) return '未知';
    // Very rough estimate: ~10m at -50dBm, ~50m at -80dBm
    const meters = Math.round(Math.pow(10, (Math.abs(rssi) - 30) / 20));
    return `~${meters}m`;
  };

  return (
    <div style={{ position: 'relative', width: '100%', display: 'flex', justifyContent: 'center' }}>
      <canvas
        ref={canvasRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHovered(null)}
        style={{ borderRadius: 12 }}
      />
      {hovered && (
        <div
          style={{
            position: 'absolute',
            left: hovered.x + 15,
            top: hovered.y - 10,
            background: 'rgba(29, 33, 41, 0.95)',
            color: '#fff',
            padding: '8px 12px',
            borderRadius: 8,
            fontSize: 12,
            fontFamily: 'var(--cyber-mono)',
            pointerEvents: 'none',
            zIndex: 10,
            boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
            minWidth: 160,
          }}
        >
          <div style={{ color: getDeviceColor(hovered.device), fontWeight: 700, marginBottom: 4 }}>
            {hovered.device.mac_address}
          </div>
          <div>类型: {hovered.device.type === 'ble' ? 'BLE' : 'WiFi'}</div>
          <div>身份: {getDeviceLabel(hovered.device)}</div>
          <div>信号: {hovered.device.signal_strength ?? '—'} dBm</div>
          <div>距离: {rssiToMeter(hovered.device.signal_strength)}</div>
          <div>状态: {hovered.device.is_online ? '🟢 在线' : '⚪ 离线'}</div>
        </div>
      )}

      {/* Legend */}
      <div
        style={{
          position: 'absolute',
          bottom: 8,
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex',
          gap: 16,
          fontSize: 11,
          color: 'var(--cyber-text-dim)',
          background: 'rgba(255,255,255,0.85)',
          padding: '4px 14px',
          borderRadius: 6,
        }}
      >
        <span><span style={{ color: '#52c41a' }}>●</span> 已知</span>
        <span><span style={{ color: '#ff4d4f' }}>●</span> 陌生人</span>
        <span><span style={{ color: '#fa8c16' }}>●</span> 随机MAC</span>
        <span><span style={{ color: '#1890ff' }}>●</span> BLE</span>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: 验证组件编译**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx tsc --noEmit 2>&1 | head -20`
Expected:
  - Exit code: 0
  - No error output

- [ ] **Step 3: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-web/src/components/RadarView.tsx && git commit -m "feat(web): add RadarView component with canvas sweep animation"`

---

### Task 4: Frontend — Add Radar page and navigation

**Depends on:** Task 3
**Files:**
- Create: `stranger-air-sensor-web/src/pages/Radar.tsx`
- Modify: `stranger-air-sensor-web/src/App.tsx:2,37-54` (add import + route + menu)

- [ ] **Step 1: 创建 Radar 页面**

```typescript
// stranger-air-sensor-web/src/pages/Radar.tsx
import { Card, Row, Col, Tag, Typography } from 'antd';
import { RadarChartOutlined, ReloadOutlined } from '@ant-design/icons';
import RadarView from '../components/RadarView';
import { useEffect, useState, useCallback } from 'react';
import { api } from '../api/client';
import type { RadarDevice } from '../types';

const { Text } = Typography;

export default function RadarPage() {
  const [devices, setDevices] = useState<RadarDevice[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchRadar = useCallback(() => {
    api.radar().then(setDevices).catch(() => {}).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    fetchRadar();
    const timer = setInterval(fetchRadar, 5000);
    return () => clearInterval(timer);
  }, [fetchRadar]);

  const wifiDevices = devices.filter(d => d.type === 'wifi');
  const bleDevices = devices.filter(d => d.type === 'ble');
  const onlineDevices = devices.filter(d => d.is_online);
  const strangers = devices.filter(d => !d.is_known);

  return (
    <div style={{ padding: '24px 28px' }}>
      <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
        <RadarChartOutlined style={{ color: 'var(--cyber-primary)', fontSize: 22 }} />
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--cyber-text)' }}>
            设备雷达
          </h2>
          <span style={{ color: 'var(--cyber-text-dim)', fontSize: 12 }}>
            实时信号强度雷达图 · RSSI 距离估算 · 5秒刷新
          </span>
        </div>
        <Tag color="blue" style={{ fontSize: 12 }}>
          共 {devices.length} 台设备
        </Tag>
      </div>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={18}>
          <Card
            styles={{ body: { padding: '16px 16px 32px', display: 'flex', justifyContent: 'center' } }}
          >
            <RadarView />
          </Card>
        </Col>
        <Col xs={24} xl={6}>
          <Card title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>设备统计</span>} style={{ marginBottom: 16 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 13 }}>WiFi 设备</Text>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#722ed1' }}>{wifiDevices.length}</Text>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 13 }}>BLE 设备</Text>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#1890ff' }}>{bleDevices.length}</Text>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 13 }}>在线</Text>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: '#52c41a' }}>{onlineDevices.length}</Text>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 13 }}>陌生人</Text>
                <Text strong style={{ fontSize: 13, fontFamily: 'var(--cyber-mono)', color: strangers.length > 0 ? '#ff4d4f' : '#52c41a' }}>{strangers.length}</Text>
              </div>
            </div>
          </Card>

          <Card title={<span style={{ fontSize: 12, letterSpacing: 0.5 }}>距离说明</span>}>
            <div style={{ fontSize: 12, color: 'var(--cyber-text-dim)', lineHeight: 2 }}>
              <div>🔴 中心 = 传感器位置</div>
              <div>📏 距离基于 RSSI 信号强度估算</div>
              <div>📡 近: -20~-40 dBm</div>
              <div>📡 中: -40~-60 dBm</div>
              <div>📡 远: -60~-80 dBm</div>
              <div>📡 极远: -80~-90 dBm</div>
              <div style={{ marginTop: 8, fontSize: 11, color: 'var(--cyber-text-dim)', opacity: 0.7 }}>
                * 距离为估算值，实际受环境因素影响
              </div>
            </div>
          </Card>
        </Col>
      </Row>
    </div>
  );
}
```

- [ ] **Step 2: 修改 App.tsx — 添加雷达路由和导航菜单**
文件: `stranger-air-sensor-web/src/App.tsx`

在 import 区块添加 Radar 页面导入:
```typescript
import Radar from './pages/Radar';
```

在 Menu items 数组中（约 line 38-42）的仪表盘项之后添加:
```typescript
            { key: '/radar', icon: <RadarChartOutlined />, label: '设备雷达' },
```

在 Routes 区块（约 line 49-54）的仪表盘路由之后添加:
```typescript
            <Route path="/radar" element={<Radar />} />
```

- [ ] **Step 3: 验证前端编译并构建**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor/stranger-air-sensor-web && npx tsc --noEmit && npx vite build 2>&1 | tail -10`
Expected:
  - Exit code: 0
  - Output contains "built in"

- [ ] **Step 4: 提交**
Run: `cd /home/cc11001100/github/wireless-sec/stranger-air-sensor && git add stranger-air-sensor-web/src/pages/Radar.tsx stranger-air-sensor-web/src/App.tsx && git commit -m "feat(web): add radar page with device visualization and navigation"`
