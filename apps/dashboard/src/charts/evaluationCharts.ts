/**
 * What goes into each evaluation chart: titles, bars, axes and tooltip text. Kept apart from the
 * page so the export script draws exactly the same charts as the Evaluation tab.
 */
import {
  ABLATIONS,
  type HoldoutRow,
  RELIABILITY,
  SYSTEMS,
  type SystemId,
} from '../data/evalResults.ts';
import { dollars, percent } from '../utils/format.ts';
import type { Bar } from './BarChart.tsx';

const nameOf = (id: SystemId) => SYSTEMS.find((s) => s.id === id)?.name ?? id;
const whatOf = (id: SystemId) => SYSTEMS.find((s) => s.id === id)?.what ?? '';

/** 150 -> "2m 30s", 300 -> "5m", 30 -> "30s". */
export function niceSeconds(seconds: number): string {
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m === 0) return `${s}s`;
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

/** A round top for an axis and evenly spaced ticks up to it, e.g. 2,864 -> 3,000. */
function niceAxis(maxValue: number, steps = 4): { max: number; ticks: number[] } {
  const rough = maxValue / steps;
  const power = 10 ** Math.floor(Math.log10(rough || 1));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough) ?? rough;
  const max = Math.ceil(maxValue / step) * step;
  const ticks: number[] = [];
  for (let t = 0; t <= max + step / 2; t += step) ticks.push(t);
  return { max, ticks };
}

export function accuracyChart(rows: HoldoutRow[], layout: string, faultLabel: string) {
  const bars: Bar[] = rows.map((row) => ({
    key: row.system,
    label: nameOf(row.system),
    sublabel: whatOf(row.system),
    value: row.accuracy.value,
    low: row.accuracy.low,
    high: row.accuracy.high,
    valueText: percent(row.accuracy.value),
    tip: [
      `${percent(row.accuracy.value)} right`,
      `95% range ${percent(row.accuracy.low)} to ${percent(row.accuracy.high)}`,
      `${row.runs.toLocaleString('en-AU')} held-out runs`,
    ],
    accent: row.system === 'engine-v3',
  }));
  return {
    title: 'Accuracy: how often the final verdict was right',
    subtitle: `Held-out runs, layout ${layout}, ${faultLabel.toLowerCase()}. Thin lines show the 95% range.`,
    bars,
    max: 1,
    ticks: [0, 0.25, 0.5, 0.75, 1],
    tickText: percent,
  };
}

export function costChart(rows: HoldoutRow[], layout: string, faultLabel: string) {
  const { max, ticks } = niceAxis(Math.max(...rows.map((r) => r.cost.high), 1));
  const bars: Bar[] = rows.map((row) => ({
    key: row.system,
    label: nameOf(row.system),
    sublabel: whatOf(row.system),
    value: row.cost.value,
    low: row.cost.low,
    high: row.cost.high,
    valueText: dollars(row.cost.value),
    tip: [
      `${dollars(row.cost.value)} per run`,
      `95% range ${dollars(row.cost.low)} to ${dollars(row.cost.high)}`,
      `${row.wastedVisits.value.toFixed(2)} wasted technician visits per run`,
    ],
    accent: row.system === 'engine-v3',
  }));
  return {
    title: 'Cost per run: wasted visits, delays and missed outages',
    subtitle: `Held-out runs, layout ${layout}, ${faultLabel.toLowerCase()}. Lower is better. Costs from docs/decision-costs.md.`,
    bars,
    max,
    ticks,
    tickText: (v: number) => (v >= 1000 ? `$${v / 1000}K` : `$${v}`),
  };
}

export function calibrationChart() {
  const runs = RELIABILITY.reduce((sum, b) => sum + b.runs, 0);
  return {
    title: 'Calibration: does "80% sure" mean right 80% of the time?',
    subtitle: `Engine v3 final verdicts, all three held-out layouts (${runs.toLocaleString('en-AU')} runs).`,
    bins: RELIABILITY,
  };
}

export function ablationChart() {
  const all = ABLATIONS.find((a) => a.variant === 'all clues');
  const rest = ABLATIONS.filter((a) => a !== all).sort((a, b) => b.accuracy - a.accuracy);
  const ordered = all ? [all, ...rest] : rest;
  const bars: Bar[] = ordered.map((row) => ({
    key: row.variant,
    label: row.name,
    value: row.accuracy,
    valueText: percent(row.accuracy),
    tip: [
      `${percent(row.accuracy)} right`,
      `${dollars(row.cost)} per run`,
      `${row.wastedVisits.toFixed(2)} wasted visits per run`,
    ],
    accent: row === all,
  }));
  return {
    title: 'Ablations: which clues the engine needs',
    subtitle: 'Engine v3 retrained with one clue left out. Development runs, layout 42.',
    bars,
    max: 1,
    ticks: [0, 0.25, 0.5, 0.75, 1],
    tickText: percent,
  };
}
