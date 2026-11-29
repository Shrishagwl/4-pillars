/**
 * A card around one chart: the download buttons, the tooltip, and an optional table under the
 * chart so every number can be read without hovering.
 */
import { type ReactNode, useRef, useState } from 'react';
import { downloadPng, downloadSvg } from './download.ts';
import type { Tip, TipHandler } from './theme.ts';

interface Props {
  /** File name for downloads, without the extension. */
  name: string;
  /** Draws the chart; it calls onTip when a mark is hovered or focused. */
  chart: (onTip: TipHandler) => ReactNode;
  children?: ReactNode;
}

export function ChartCard({ name, chart, children }: Props) {
  const frame = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ lines: string[]; left: number; top: number } | null>(null);

  function onTip(next: Tip | null) {
    if (!next || !frame.current) {
      setTip(null);
      return;
    }
    const box = frame.current.getBoundingClientRect();
    const mark = next.anchor.getBoundingClientRect();
    setTip({
      lines: next.lines,
      left: Math.min(mark.left - box.left + mark.width / 2, box.width - 120),
      top: mark.top - box.top,
    });
  }

  const svg = () => frame.current?.querySelector('svg');

  return (
    <section className="card chart-card">
      <div className="chart-card__actions">
        <button
          type="button"
          className="button button--ghost button--small"
          onClick={() => {
            const el = svg();
            if (el) downloadSvg(el, name);
          }}
        >
          Download SVG
        </button>
        <button
          type="button"
          className="button button--ghost button--small"
          onClick={() => {
            const el = svg();
            if (el) downloadPng(el, name);
          }}
        >
          Download PNG
        </button>
      </div>
      <div className="chart-card__frame" ref={frame}>
        {chart(onTip)}
        {tip && (
          <div className="chart-tip" style={{ left: tip.left, top: tip.top }} role="status">
            <strong>{tip.lines[0]}</strong>
            {tip.lines.slice(1).map((line) => (
              <span key={line}>{line}</span>
            ))}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}
