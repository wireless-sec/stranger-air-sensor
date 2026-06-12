import { useEffect, useRef, useState, useCallback } from 'react';
import { api } from '../api/client';
import type { RadarDevice, Sensor } from '../types';

/** Radar radius in meters */
const RADAR_SCALE = 25;

/** Convert meters to radar coordinate (0=center, 1=edge) */
function metersToRadar(meters: number): number {
  return Math.min(1, Math.max(0.05, meters / RADAR_SCALE));
}

/** Convert RSSI to estimated distance in meters */
function rssiToMeters(rssi: number | null): number {
  if (rssi === null) return 15;
  const dist = Math.pow(10, (Math.abs(rssi) - 30) / 20);
  return Math.max(0.5, Math.min(dist, RADAR_SCALE));
}

/** Deterministic angle from MAC — ONLY used when no real position available */
function macToAngle(mac: string): number {
  let hash = 0;
  for (let i = 0; i < mac.length; i++) {
    hash = ((hash << 5) - hash) + mac.charCodeAt(i);
    hash |= 0;
  }
  return (Math.abs(hash) % 360) * (Math.PI / 180);
}

function getDeviceColor(dev: RadarDevice): string {
  if (dev.type === 'cellular') return '#722ed1';
  if (dev.type === 'ble') return '#1890ff';
  if (dev.is_known) return '#52c41a';
  if (dev.is_random_mac) return '#fa8c16';
  return '#ff4d4f';
}

function getDeviceLabel(dev: RadarDevice): string {
  if (dev.type === 'cellular') return dev.is_known ? '已知基站' : '未知基站';
  if (dev.type === 'ble') return 'BLE';
  if (dev.is_known) return '已知';
  if (dev.is_random_mac) return '随机MAC';
  return '陌生人';
}

function getTypeIcon(dev: RadarDevice): string {
  if (dev.type === 'cellular') return '📡';
  if (dev.type === 'ble') return '📶';
  return '📶';
}

interface BlipPosition {
  device: RadarDevice;
  x: number;
  y: number;
}

export default function RadarView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);
  const angleRef = useRef(0);
  const blipsRef = useRef<BlipPosition[]>([]);
  const [devices, setDevices] = useState<RadarDevice[]>([]);
  const [sensors, setSensors] = useState<Sensor[]>([]);
  const [hovered, setHovered] = useState<BlipPosition | null>(null);

  const fetchDevices = useCallback(() => {
    api.radar().then(setDevices).catch(() => {});
    api.sensors().then(setSensors).catch(() => {});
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

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const parent = canvas.parentElement;
      const size = Math.min(parent?.clientWidth || 560, 560);
      canvas.width = size * dpr;
      canvas.height = size * dpr;
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const cx = () => parseFloat(canvas.style.width) / 2;
    const cy = () => parseFloat(canvas.style.height) / 2;
    const maxR = () => parseFloat(canvas.style.width) / 2 - 30;

    const draw = () => {
      const w = parseFloat(canvas.style.width);
      const h = parseFloat(canvas.style.height);
      const x0 = cx();
      const y0 = cy();
      const r = maxR();

      ctx.clearRect(0, 0, w, h);

      // Background circle with gradient
      const bgGrad = ctx.createRadialGradient(x0, y0, 0, x0, y0, r);
      bgGrad.addColorStop(0, 'rgba(22, 119, 255, 0.03)');
      bgGrad.addColorStop(0.5, 'rgba(22, 119, 255, 0.05)');
      bgGrad.addColorStop(1, 'rgba(22, 119, 255, 0.08)');
      ctx.fillStyle = bgGrad;
      ctx.beginPath();
      ctx.arc(x0, y0, r, 0, Math.PI * 2);
      ctx.fill();

      // Outer ring border
      ctx.beginPath();
      ctx.arc(x0, y0, r, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(22, 119, 255, 0.3)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Concentric rings with distance labels
      const rings = [0.25, 0.5, 0.75, 1.0];
      const ringLabels = ['~6m', '~13m', '~19m', '~25m+'];
      rings.forEach((ri, idx) => {
        if (ri < 1) {
          ctx.beginPath();
          ctx.arc(x0, y0, r * ri, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(22, 119, 255, 0.12)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        // Ring distance label
        ctx.font = '10px monospace';
        ctx.fillStyle = 'rgba(134, 144, 156, 0.6)';
        ctx.textAlign = 'center';
        ctx.fillText(ringLabels[idx], x0, y0 - r * ri + 14);
      });

      // Cross lines
      ctx.beginPath();
      ctx.moveTo(x0 - r, y0);
      ctx.lineTo(x0 + r, y0);
      ctx.moveTo(x0, y0 - r);
      ctx.lineTo(x0, y0 + r);
      ctx.strokeStyle = 'rgba(22, 119, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Diagonal lines
      ctx.beginPath();
      const d = r * 0.707;
      ctx.moveTo(x0 - d, y0 - d);
      ctx.lineTo(x0 + d, y0 + d);
      ctx.moveTo(x0 + d, y0 - d);
      ctx.lineTo(x0 - d, y0 + d);
      ctx.strokeStyle = 'rgba(22, 119, 255, 0.05)';
      ctx.stroke();

      // Sweep glow trail
      const sweepAngle = angleRef.current;
      for (let i = 0; i < 40; i++) {
        const a = sweepAngle - (i * 0.015);
        const alpha = (40 - i) / 40 * 0.12;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.arc(x0, y0, r, a - 0.015, a);
        ctx.closePath();
        ctx.fillStyle = `rgba(22, 119, 255, ${alpha})`;
        ctx.fill();
      }

      // Sweep line
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(
        x0 + Math.cos(sweepAngle) * r,
        y0 + Math.sin(sweepAngle) * r,
      );
      ctx.strokeStyle = 'rgba(22, 119, 255, 0.7)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Center dot with pulse
      const centerPulse = (Date.now() % 3000) / 3000;
      ctx.beginPath();
      ctx.arc(x0, y0, 8 + centerPulse * 4, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(22, 119, 255, ${0.1 * (1 - centerPulse)})`;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(x0, y0, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#1677ff';
      ctx.shadowColor = '#1677ff';
      ctx.shadowBlur = 10;
      ctx.fill();
      ctx.shadowBlur = 0;

      // Center label
      ctx.font = 'bold 10px monospace';
      ctx.fillStyle = 'rgba(22, 119, 255, 0.8)';
      ctx.textAlign = 'center';
      ctx.fillText('SENSOR', x0, y0 + 18);

      // Draw registered sensor positions
      sensors.filter(s => s.is_active && s.pos_x !== null).forEach((s) => {
        const sx = x0 + ((s.pos_x || 0) / RADAR_SCALE) * r;
        const sy = y0 - ((s.pos_y || 0) / RADAR_SCALE) * r;
        // Sensor square marker
        ctx.shadowColor = '#13c2c2';
        ctx.shadowBlur = 8;
        ctx.fillStyle = '#13c2c2';
        ctx.fillRect(sx - 4, sy - 4, 8, 8);
        ctx.shadowBlur = 0;
        // Sensor label
        ctx.font = '9px monospace';
        ctx.fillStyle = '#13c2c2';
        ctx.textAlign = 'center';
        ctx.fillText(s.name || s.sensor_id, sx, sy - 8);
      });

      // Device blips
      const newBlips: BlipPosition[] = [];
      devices.forEach((dev) => {
        // Determine blip position: real triangulated coords if available, else RSSI fallback
        let bx: number, by: number;
        let hasRealPosition = false;

        if (dev.pos_x !== null && dev.pos_y !== null) {
          // Real triangulated position — convert meters to radar coordinates
          bx = x0 + (dev.pos_x / RADAR_SCALE) * r;
          by = y0 - (dev.pos_y / RADAR_SCALE) * r; // Y inverted (up = positive)
          hasRealPosition = true;
        } else {
          // Fallback: RSSI distance + MAC hash angle (direction unknown)
          const distMeters = rssiToMeters(dev.signal_strength);
          const distNorm = metersToRadar(distMeters);
          const angle = macToAngle(dev.mac_address);
          bx = x0 + Math.cos(angle) * distNorm * r;
          by = y0 + Math.sin(angle) * distNorm * r;
        }

        const color = getDeviceColor(dev);

        // Cellular towers use diamond shape, others use circles
        const isCellular = dev.type === 'cellular';
        const blipSize = dev.is_online ? (isCellular ? 6 : 5) : (isCellular ? 4 : 3);

        newBlips.push({ device: dev, x: bx, y: by });

        // Glow effect
        ctx.shadowColor = color;
        ctx.shadowBlur = dev.is_online ? 12 : 4;

        if (isCellular) {
          // Diamond shape for cellular towers
          ctx.beginPath();
          ctx.moveTo(bx, by - blipSize);
          ctx.lineTo(bx + blipSize, by);
          ctx.lineTo(bx, by + blipSize);
          ctx.lineTo(bx - blipSize, by);
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.fill();
        } else {
          // Circle for WiFi/BLE
          ctx.beginPath();
          ctx.arc(bx, by, blipSize, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
        }
        ctx.shadowBlur = 0;

        // Pulse ring for online devices
        if (dev.is_online && dev.signal_strength !== null) {
          const pulse = (Date.now() % 2000) / 2000;
          ctx.globalAlpha = 0.3 * (1 - pulse);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(bx, by, blipSize + pulse * 6, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        // Position quality indicator
        if (dev.position_quality === 'triangulated') {
          ctx.font = '8px sans-serif';
          ctx.fillStyle = '#52c41a';
          ctx.fillText('📍', bx + blipSize + 2, by - 2);
        } else if (dev.position_quality === 'bilateral') {
          ctx.font = '8px sans-serif';
          ctx.fillStyle = '#fa8c16';
          ctx.fillText('📍', bx + blipSize + 2, by - 2);
        } else if (!hasRealPosition && dev.type !== 'cellular') {
          // Show "direction unknown" indicator for devices without real position
          ctx.font = '7px sans-serif';
          ctx.fillStyle = 'rgba(134, 144, 156, 0.5)';
          ctx.fillText('?', bx + blipSize + 2, by - 2);
        }

        // Label for online devices
        if (dev.is_online) {
          ctx.font = '9px monospace';
          ctx.fillStyle = color;
          ctx.globalAlpha = 0.8;
          ctx.textAlign = 'center';
          const label = isCellular
            ? (dev.name || 'Cell')
            : dev.mac_address.slice(-5);
          ctx.fillText(label, bx, by - blipSize - 5);
          ctx.globalAlpha = 1;
        }
      });
      blipsRef.current = newBlips;

      // No data message
      if (devices.length === 0) {
        ctx.font = '14px sans-serif';
        ctx.fillStyle = 'rgba(134, 144, 156, 0.6)';
        ctx.textAlign = 'center';
        ctx.fillText('暂无设备数据', x0, y0 - 20);
        ctx.font = '11px sans-serif';
        ctx.fillText('请确保传感器正在运行', x0, y0 + 5);
      }

      // Advance sweep
      angleRef.current += 0.012;
      animRef.current = requestAnimationFrame(draw);
    };

    animRef.current = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animRef.current);
  }, [devices]);

  // Handle mouse hover
  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    let found: BlipPosition | null = null;
    for (const blip of blipsRef.current) {
      if (Math.hypot(mx - blip.x, my - blip.y) < 14) {
        found = blip;
        break;
      }
    }
    setHovered(found);
    canvas.style.cursor = found ? 'pointer' : 'default';
  }, []);

  const rssiToMeter = (rssi: number | null): string => {
    if (rssi === null) return '未知（无信号数据）';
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
            left: Math.min(hovered.x + 15, parseFloat(canvasRef.current?.style.width || '560') - 200),
            top: Math.max(hovered.y - 80, 10),
            background: 'rgba(29, 33, 41, 0.95)',
            color: '#fff',
            padding: '12px 16px',
            borderRadius: 10,
            fontSize: 12,
            fontFamily: 'monospace',
            pointerEvents: 'none',
            zIndex: 10,
            boxShadow: '0 4px 16px rgba(0,0,0,0.3)',
            minWidth: 190,
            lineHeight: 1.9,
            border: `1px solid ${getDeviceColor(hovered.device)}40`,
          }}
        >
          <div style={{ color: getDeviceColor(hovered.device), fontWeight: 700, marginBottom: 4, fontSize: 13 }}>
            {getTypeIcon(hovered.device)} {hovered.device.type === 'cellular' ? (hovered.device.name || hovered.device.mac_address) : hovered.device.mac_address}
          </div>
          <div>类型: {hovered.device.type === 'cellular' ? '蜂窝基站' : hovered.device.type === 'ble' ? 'BLE 蓝牙' : 'WiFi'}</div>
          <div>身份: <span style={{ color: getDeviceColor(hovered.device) }}>{getDeviceLabel(hovered.device)}</span></div>
          <div>信号: {hovered.device.signal_strength ?? '—'} dBm {hovered.device.signal_strength && hovered.device.signal_strength > -60 ? '(强)' : hovered.device.signal_strength && hovered.device.signal_strength > -80 ? '(中)' : '(弱)'}</div>
          <div>估算距离: {rssiToMeter(hovered.device.signal_strength)}</div>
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
          gap: 14,
          fontSize: 11,
          color: '#86909c',
          background: 'rgba(255,255,255,0.9)',
          padding: '5px 16px',
          borderRadius: 6,
        }}
      >
        <span><span style={{ color: '#52c41a' }}>●</span> 已知设备</span>
        <span><span style={{ color: '#ff4d4f' }}>●</span> 陌生人</span>
        <span><span style={{ color: '#fa8c16' }}>●</span> 随机MAC</span>
        <span><span style={{ color: '#1890ff' }}>●</span> BLE</span>
        <span><span style={{ color: '#722ed1' }}>◆</span> 基站</span>
      </div>
    </div>
  );
}
