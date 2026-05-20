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
