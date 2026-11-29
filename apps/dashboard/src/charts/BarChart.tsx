/**
 * A horizontal bar chart drawn in plain SVG. Used for accuracy, cost per run and the ablations.
 *
 * One bar per row, all starting from zero. The highlighted bar (engine v3) is blue and the rest
 * are grey, and every bar is named on the left, so colour is never the only way to tell them
 * apart. An optional thin line on each bar shows the 95% range.
 */
import { useState } from 'react';
import { barPath, CHART, type TipHandler } from './theme.ts';

export interface Bar {
  key: string;
  label: string;
  sublabel?: string;
  value: number;
  /** The 95% range, drawn as a thin line across the bar's end. */
  low?: number;
  high?: number;
  /** The text at the bar's end, e.g. "98%". */
  valueText: string;
  /** What the tooltip says. */
  tip: string[];
  accent: boolean;
}

interface Props {
  title: string;
  subtitle?: string;
  bars: Bar[];
  /** The right-hand end of the axis. */
  max: number;
  ticks: number[];
  tickText: (value: number) => string;
  /** A vertical line to compare against, e.g. accuracy with all clues. */
  reference?: { value: number; label: string };
  onTip?: TipHandler;
}

const WIDTH = 720;
const LABEL_WIDTH = 230; // room for the names on the left
const VALUE_ROOM = 90; // room for the value text after the longest bar
const TOP = 72; // title and subtitle
const ROW = 40;
const BAR = 20; // bar thickness, under the 24px cap
const AXIS = 32;

export function BarChart({ title, subtitle, bars, max, ticks, tickText, reference, onTip }: Props) {
  const [hovered, setHovered] = useState<string | null>(null);
  const plotWidth = WIDTH - LABEL_WIDTH - VALUE_ROOM;
  const height = TOP + bars.length * ROW + AXIS;
  const x = (value: number) => LABEL_WIDTH + (Math.min(value, max) / max) * plotWidth;
  const plotBottom = TOP + bars.length * ROW;

  function show(bar: Bar, element: Element) {
    setHovered(bar.key);
    onTip?.({ lines: bar.tip, anchor: element });
  }
  function hide() {
    setHovered(null);
    onTip?.(null);
  }

  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${height}`}
      width={WIDTH}
      height={height}
      fontFamily={CHART.font}
      role="img"
      aria-label={`${title}. ${bars.map((b) => `${b.label}: ${b.valueText}`).join('; ')}`}
    >
      <rect width={WIDTH} height={height} fill={CHART.surface} />
      <text x={0} y={24} fontSize={18} fontWeight={700} fill={CHART.text}>
        {title}
      </text>
      {subtitle && (
        <text x={0} y={46} fontSize={13} fill={CHART.muted}>
          {subtitle}
        </text>
      )}

      {ticks.map((tick) => (
        <g key={tick}>
          <line
            x1={x(tick)}
            x2={x(tick)}
            y1={TOP - 4}
            y2={plotBottom}
            stroke={CHART.grid}
            strokeWidth={1}
          />
          <text
            x={x(tick)}
            y={plotBottom + 18}
            fontSize={11}
            fill={CHART.muted}
            textAnchor="middle"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {tickText(tick)}
          </text>
        </g>
      ))}

      {bars.map((bar, i) => {
        const top = TOP + i * ROW;
        const middle = top + ROW / 2;
        const end = Math.max(x(bar.value), bar.high === undefined ? 0 : x(bar.high));
        const isHovered = hovered === bar.key;
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: hover and keyboard focus only show the tooltip
          <g
            key={bar.key}
            tabIndex={onTip ? 0 : undefined}
            aria-label={`${bar.label}: ${bar.tip.join(', ')}`}
            onPointerEnter={(e) => show(bar, e.currentTarget)}
            onPointerLeave={hide}
            onFocus={(e) => show(bar, e.currentTarget)}
            onBlur={hide}
            style={onTip ? { cursor: 'default', outline: 'none' } : undefined}
          >
            {/* The whole row is the hover target, not just the painted bar. */}
            <rect x={0} y={top} width={WIDTH} height={ROW} fill="transparent" />
            <text
              x={LABEL_WIDTH - 14}
              y={bar.sublabel ? middle - 3 : middle + 4}
              fontSize={13}
              fontWeight={bar.accent ? 700 : 500}
              fill={CHART.text}
              textAnchor="end"
            >
              {bar.label}
            </text>
            {bar.sublabel && (
              <text
                x={LABEL_WIDTH - 14}
                y={middle + 12}
                fontSize={11}
                fill={CHART.muted}
                textAnchor="end"
              >
                {bar.sublabel}
              </text>
            )}
            <path
              d={barPath(LABEL_WIDTH, middle - BAR / 2, x(bar.value) - LABEL_WIDTH, BAR)}
              fill={bar.accent ? CHART.accent : CHART.other}
              opacity={isHovered ? 0.8 : 1}
            />
            {bar.low !== undefined && bar.high !== undefined && bar.high > bar.low && (
              <g stroke={CHART.text} strokeWidth={1.5}>
                <line x1={x(bar.low)} x2={x(bar.high)} y1={middle} y2={middle} />
                <line x1={x(bar.low)} x2={x(bar.low)} y1={middle - 4} y2={middle + 4} />
                <line x1={x(bar.high)} x2={x(bar.high)} y1={middle - 4} y2={middle + 4} />
              </g>
            )}
            <text
              x={end + 8}
              y={middle + 4}
              fontSize={13}
              fontWeight={600}
              fill={CHART.text}
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {bar.valueText}
            </text>
          </g>
        );
      })}

      {reference && (
        <g>
          <line
            x1={x(reference.value)}
            x2={x(reference.value)}
            y1={TOP - 10}
            y2={plotBottom}
            stroke={CHART.reference}
            strokeWidth={1}
          />
          <text
            x={x(reference.value)}
            y={TOP - 14}
            fontSize={11}
            fill={CHART.muted}
            textAnchor="middle"
          >
            {reference.label}
          </text>
        </g>
      )}

      <line
        x1={LABEL_WIDTH}
        x2={LABEL_WIDTH}
        y1={TOP - 4}
        y2={plotBottom}
        stroke={CHART.muted}
        strokeWidth={1}
      />
    </svg>
  );
}
