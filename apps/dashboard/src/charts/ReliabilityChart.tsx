/**
 * The calibration chart (also called a reliability diagram).
 *
 * Each dot is a group of final verdicts with similar confidence. Across: how sure the engine said
 * it was. Up: how often it was right. On the diagonal line, "80% sure" is right 80% of the time.
 * Above the line the engine was right more often than it claimed (under-confident); below it,
 * less often (over-confident). Groups with very few runs are drawn hollow, because one or two
 * runs can move them a lot.
 */
import { useState } from 'react';
import type { ReliabilityBin } from '../data/evalResults.ts';
import { CHART, type TipHandler } from './theme.ts';

interface Props {
  title: string;
  subtitle?: string;
  bins: ReliabilityBin[];
  onTip?: TipHandler;
}

const WIDTH = 720;
const HEIGHT = 480;
const LEFT = 72;
const RIGHT = 32;
const TOP = 96; // title, subtitle and key
const BOTTOM = 60;
const X_MIN = 0.5; // the engine never says it is less than 50% sure
const FEW_RUNS = 30;

const pct = (value: number) => `${Math.round(value * 100)}%`;

export function ReliabilityChart({ title, subtitle, bins, onTip }: Props) {
  const [hovered, setHovered] = useState<string | null>(null);
  const plotWidth = WIDTH - LEFT - RIGHT;
  const plotHeight = HEIGHT - TOP - BOTTOM;
  const x = (said: number) => LEFT + ((said - X_MIN) / (1 - X_MIN)) * plotWidth;
  const y = (right: number) => TOP + (1 - right) * plotHeight;
  const xTicks = [0.5, 0.6, 0.7, 0.8, 0.9, 1];
  const yTicks = [0, 0.25, 0.5, 0.75, 1];

  function tipLines(bin: ReliabilityBin): string[] {
    return [
      `Right ${pct(bin.right)} of the time`,
      `Said about ${pct(bin.said)} sure`,
      `${bin.runs.toLocaleString('en-AU')} runs`,
    ];
  }

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      width={WIDTH}
      height={HEIGHT}
      fontFamily={CHART.font}
      role="img"
      aria-label={`${title}. ${bins
        .map((b) => `said ${pct(b.said)}, right ${pct(b.right)}, ${b.runs} runs`)
        .join('; ')}`}
    >
      <rect width={WIDTH} height={HEIGHT} fill={CHART.surface} />
      <text x={0} y={24} fontSize={18} fontWeight={700} fill={CHART.text}>
        {title}
      </text>
      {subtitle && (
        <text x={0} y={46} fontSize={13} fill={CHART.muted}>
          {subtitle}
        </text>
      )}

      {/* Key: filled vs hollow dots */}
      <g fontSize={12} fill={CHART.text}>
        <circle cx={8} cy={70} r={5} fill={CHART.accent} stroke={CHART.surface} strokeWidth={2} />
        <text x={20} y={74}>
          {FEW_RUNS} or more runs
        </text>
        <circle
          cx={138}
          cy={70}
          r={4.5}
          fill={CHART.surface}
          stroke={CHART.accent}
          strokeWidth={2}
        />
        <text x={150} y={74}>
          Fewer than {FEW_RUNS} runs
        </text>
        <line x1={292} x2={312} y1={70} y2={70} stroke={CHART.reference} strokeWidth={1} />
        <text x={318} y={74}>
          Perfectly calibrated
        </text>
      </g>

      {yTicks.map((tick) => (
        <g key={`y${tick}`}>
          <line
            x1={LEFT}
            x2={WIDTH - RIGHT}
            y1={y(tick)}
            y2={y(tick)}
            stroke={CHART.grid}
            strokeWidth={1}
          />
          <text
            x={LEFT - 10}
            y={y(tick) + 4}
            fontSize={11}
            fill={CHART.muted}
            textAnchor="end"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {pct(tick)}
          </text>
        </g>
      ))}
      {xTicks.map((tick) => (
        <g key={`x${tick}`}>
          <line
            x1={x(tick)}
            x2={x(tick)}
            y1={TOP}
            y2={TOP + plotHeight}
            stroke={CHART.grid}
            strokeWidth={1}
          />
          <text
            x={x(tick)}
            y={TOP + plotHeight + 18}
            fontSize={11}
            fill={CHART.muted}
            textAnchor="middle"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {pct(tick)}
          </text>
        </g>
      ))}

      <text
        x={LEFT + plotWidth / 2}
        y={HEIGHT - 12}
        fontSize={12}
        fill={CHART.muted}
        textAnchor="middle"
      >
        How sure the engine said it was
      </text>
      <text
        x={0}
        y={0}
        fontSize={12}
        fill={CHART.muted}
        textAnchor="middle"
        transform={`translate(18 ${TOP + plotHeight / 2}) rotate(-90)`}
      >
        How often it was right
      </text>

      {/* The diagonal: said 50% and right 50%, up to said 100% and right 100%. */}
      <line
        x1={x(X_MIN)}
        y1={y(X_MIN)}
        x2={x(1)}
        y2={y(1)}
        stroke={CHART.reference}
        strokeWidth={1}
      />

      {bins.map((bin) => {
        const cx = x(bin.said);
        const cy = y(bin.right);
        const few = bin.runs < FEW_RUNS;
        // Labels sit below-right of the dot, but move so they never cross the edges or the line.
        const labelLeft = bin.said > 0.95;
        const labelAbove = bin.right < 0.1 || bin.said > 0.95;
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: hover and keyboard focus only show the tooltip
          <g
            key={bin.bucket}
            tabIndex={onTip ? 0 : undefined}
            aria-label={tipLines(bin).join(', ')}
            onPointerEnter={(e) => {
              setHovered(bin.bucket);
              onTip?.({ lines: tipLines(bin), anchor: e.currentTarget });
            }}
            onPointerLeave={() => {
              setHovered(null);
              onTip?.(null);
            }}
            onFocus={(e) => {
              setHovered(bin.bucket);
              onTip?.({ lines: tipLines(bin), anchor: e.currentTarget });
            }}
            onBlur={() => {
              setHovered(null);
              onTip?.(null);
            }}
            style={onTip ? { outline: 'none' } : undefined}
          >
            {/* A hover target much bigger than the dot. */}
            <circle cx={cx} cy={cy} r={16} fill="transparent" />
            <circle
              cx={cx}
              cy={cy}
              r={hovered === bin.bucket ? 7 : few ? 5 : 6}
              fill={few ? CHART.surface : CHART.accent}
              stroke={few ? CHART.accent : CHART.surface}
              strokeWidth={2}
            />
            <text
              x={labelLeft ? cx - 12 : cx + 12}
              y={labelAbove ? cy - 12 : cy + 18}
              fontSize={11}
              fill={CHART.muted}
              textAnchor={labelLeft ? 'end' : 'start'}
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {bin.runs.toLocaleString('en-AU')} runs
            </text>
          </g>
        );
      })}
    </svg>
  );
}
