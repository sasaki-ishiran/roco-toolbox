import { memo } from 'react';
import type { RadarData } from '../pcap/nearbyRadar';
import { formatVoiceDb, kindDotColor, kindLabel } from './nearbyBadges';

const kindText = (kinds: readonly string[]) =>
  kinds
    .filter((kind) => kind !== 'high' && kind !== 'low')
    .map(kindLabel)
    .join('·');

export interface NearbyRadarProps {
  radar: RadarData;
  /** 覆盖容器尺寸；默认铺满父容器（正方形由父容器控制） */
  className?: string;
}

/**
 * 附近精灵雷达（通透语义化重制版）：
 * - 全部使用全站语义 CSS 变量，自动适配 15 套画风（亮色/暗色/毛玻璃/液态玻璃）；
 * - 中心为自身真实坐标（307）或里程计估算坐标；视野半径 115m。
 */
/** React.memo：父层无关状态（筛选抽屉、展开卡片等）变化时不重绘 SVG 雷达。 */
export const NearbyRadar = memo(function NearbyRadar({ radar, className }: NearbyRadarProps) {
  if (radar.points.length === 0) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 rounded-2xl bg-surface-sunken/70 p-6 text-center ${
          className ?? 'aspect-square w-full'
        }`}
      >
        <div className="relative flex size-16 items-center justify-center">
          <span className="absolute inset-0 rounded-full border border-accent-line/70" />
          <span className="absolute inset-3 rounded-full border border-dashed border-accent-line" />
          <span className="size-2.5 rounded-full bg-accent/80" />
        </div>
        <p className="text-body font-medium text-ink-soft">等待附近精灵进入视野</p>
        <p className="text-caption text-ink-muted">进入野外移动后，点位将实时出现在雷达内</p>
      </div>
    );
  }

  const center = 150;
  const radius = 122;
  const rings = [0.25, 0.5, 0.75, 1];
  // 稀有或命中目标最多标 6 个，避免互相压住；其它点靠 title 提示
  const labeled = radar.points.filter((point) => point.rare || point.alert).slice(0, 6);

  return (
    <svg
      viewBox="0 0 300 300"
      preserveAspectRatio="xMidYMid meet"
      className={className ?? 'block aspect-square h-auto w-full'}
      role="img"
      aria-label="附近精灵雷达"
    >
      <defs>
        <radialGradient id="nearby-radar-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.14" />
          <stop offset="68%" stopColor="var(--color-accent)" stopOpacity="0.05" />
          <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0.01" />
        </radialGradient>
      </defs>

      <circle
        cx={center}
        cy={center}
        r={radius}
        fill="url(#nearby-radar-glow)"
        stroke="var(--color-accent-line)"
        strokeWidth="1.25"
      />
      {rings.map((ratio) => (
        <circle
          key={ratio}
          cx={center}
          cy={center}
          r={radius * ratio}
          fill="none"
          stroke="var(--color-line-strong)"
          strokeOpacity={ratio === 1 ? 0.55 : 0.45}
          strokeDasharray={ratio === 1 ? undefined : '3 4'}
        />
      ))}
      <line
        x1={center}
        y1={center - radius}
        x2={center}
        y2={center + radius}
        stroke="var(--color-line)"
        strokeOpacity="0.65"
      />
      <line
        x1={center - radius}
        y1={center}
        x2={center + radius}
        y2={center}
        stroke="var(--color-line)"
        strokeOpacity="0.65"
      />

      {/* 有朝向时正上方是人物面朝方向，不能再标「北」 */}
      <text
        x={center}
        y={16}
        textAnchor="middle"
        fontSize="10"
        fontWeight="600"
        fill="var(--color-ink-muted)"
      >
        {radar.heading == null ? '北 ↑' : '朝向 ↑'}
      </text>

      {rings.map((ratio) => (
        <text
          key={`label-${ratio}`}
          x={center + 5}
          y={center - radius * ratio + 4}
          fontSize="9"
          fill="var(--color-ink-faint)"
        >
          {`${Math.round(radar.maxDistanceM * ratio)}m`}
        </text>
      ))}

      {/* 自身圆点 */}
      <circle cx={center} cy={center} r={4.5} fill="var(--color-info)" stroke="var(--color-surface)" strokeWidth={1.8} />

      {radar.points.map((point) => {
        const cx = center + Math.max(-1, Math.min(1, point.nx)) * radius;
        const cy = center + Math.max(-1, Math.min(1, point.ny)) * radius;
        const detail = [
          `${point.name} ${point.level}级`,
          point.gender ? point.gender : '',
          point.nature ? `性格 ${point.nature}` : '',
          kindText(point.kinds),
          point.voiceDb == null ? '' : formatVoiceDb(point.voiceDb, true),
          `${point.distanceM.toFixed(1)}m ${point.bearingLabel}`,
        ]
          .filter(Boolean)
          .join(' · ');
        return (
          <g key={point.key}>
            {point.alert ? (
              <circle
                cx={cx}
                cy={cy}
                r={10}
                fill="var(--color-danger-soft)"
                fillOpacity="0.55"
                stroke="var(--color-danger-strong)"
                strokeWidth={1.75}
              />
            ) : point.rare ? (
              <circle
                cx={cx}
                cy={cy}
                r={8.5}
                fill="none"
                stroke={kindDotColor(point.kinds)}
                strokeOpacity="0.45"
                strokeWidth={1.5}
              />
            ) : null}
            <circle
              cx={cx}
              cy={cy}
              r={point.rare || point.alert ? 5.5 : 4.2}
              fill={kindDotColor(point.kinds)}
              stroke="var(--color-surface)"
              strokeWidth={1.6}
            >
              <title>{detail}</title>
            </circle>
          </g>
        );
      })}

      {labeled.map((point) => (
        <text
          key={`name-${point.key}`}
          x={center + Math.max(-1, Math.min(1, point.nx)) * radius + 9}
          y={center + Math.max(-1, Math.min(1, point.ny)) * radius + 3}
          fontSize="9.5"
          fontWeight="600"
          fill="var(--color-ink-strong)"
        >
          {point.name}
        </text>
      ))}
    </svg>
  );
});
