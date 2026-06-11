import { useEffect, useRef, useState, useCallback } from 'react';
import { api } from '../api/client';
import type { RadarDevice } from '../types';

/** Convert RSSI (typically -30 to -90) to normalized distance 0..1 (0=close, 1=far) */
function rssiToDistance(rssi: number | null): number {
  if (rssi === null) return 0.7;
  const abs = Math.abs(rssi);
  const norm = (abs - 20) / 70;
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
  const [hovered, setHovered] = useState<BlipPosition | null>(null);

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

      // Background circle
      const bgGrad = ctx.createRadialGradient(x0, y0, 0, x0, y0, r);
      bgGrad.addColorStop(0, 'rgba(22, 119, 255, 0.03)');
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

      // Concentric rings
      const rings = [0.25, 0.5, 0.75, 1.0];
      const ringLabels = ['近', '中', '远', '极远'];
      rings.forEach((ri, idx) => {
        if (ri < 1) {
          ctx.beginPath();
          ctx.arc(x0, y0, r * ri, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(22, 119, 255, 0.12)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        // Ring label
        ctx.font = '10px monospace';
        ctx.fillStyle = 'rgba(134, 144, 156, 0.5)';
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

      // Center dot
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

      // Device blips
      const newBlips: BlipPosition[] = [];
      devices.forEach((dev) => {
        const dist = rssiToDistance(dev.signal_strength);
        const angle = macToAngle(dev.mac_address);
        const blipR = dist * r;
        const bx = x0 + Math.cos(angle) * blipR;
        const by = y0 + Math.sin(angle) * blipR;
        const color = getDeviceColor(dev);
        const blipSize = dev.is_online ? 5 : 3;

        newBlips.push({ device: dev, x: bx, y: by });

        // Glow effect
        ctx.shadowColor = color;
        ctx.shadowBlur = dev.is_online ? 12 : 4;
        ctx.beginPath();
        ctx.arc(bx, by, blipSize, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.shadowBlur = 0;

        // Pulse ring for online devices
        if (dev.is_online && dev.signal_strength !== null) {
          const pulse = (Date.now() % 2000) / 2000;
          ctx.beginPath();
          ctx.arc(bx, by, blipSize + pulse * 6, 0, Math.PI * 2);
          ctx.strokeStyle = color.replace(')', `, ${0.4 * (1 - pulse)})`).replace('rgb', 'rgba');
          // Use hex color with alpha workaround
          ctx.globalAlpha = 0.3 * (1 - pulse);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        // MAC label for online devices
        if (dev.is_online) {
          ctx.font = '9px monospace';
          ctx.fillStyle = color;
          ctx.globalAlpha = 0.8;
          ctx.textAlign = 'center';
          ctx.fillText(dev.mac_address.slice(-5), bx, by - blipSize - 5);
          ctx.globalAlpha = 1;
        }
      });
      blipsRef.current = newBlips;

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
    if (rssi === null) return '未知';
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
            left: Math.min(hovered.x + 15, parseFloat(canvasRef.current?.style.width || '560') - 180),
            top: Math.max(hovered.y - 60, 10),
            background: 'rgba(29, 33, 41, 0.95)',
            color: '#fff',
            padding: '10px 14px',
            borderRadius: 8,
            fontSize: 12,
            fontFamily: 'monospace',
            pointerEvents: 'none',
            zIndex: 10,
            boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
            minWidth: 170,
            lineHeight: 1.8,
          }}
        >
          <div style={{ color: getDeviceColor(hovered.device), fontWeight: 700, marginBottom: 4, fontSize: 13 }}>
            {hovered.device.mac_address}
          </div>
          <div>类型: {hovered.device.type === 'ble' ? 'BLE' : 'WiFi'}</div>
          <div>身份: <span style={{ color: getDeviceColor(hovered.device) }}>{getDeviceLabel(hovered.device)}</span></div>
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
          color: '#86909c',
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
