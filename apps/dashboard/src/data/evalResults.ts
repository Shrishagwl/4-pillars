/**
 * The evaluation results (task 10), read straight from the CSV files the eval writes to
 * eval/results. Vite's `?raw` import turns each file into a string at build time, so the
 * dashboard always shows the numbers that are committed, with nothing copied by hand.
 *
 * Re-run the eval (see eval/README.md) and rebuild, and the Evaluation tab updates by itself.
 */
import ablationsCsv from '../../../../eval/results/ablations.csv?raw';
import holdoutCsv from '../../../../eval/results/holdout.csv?raw';
import reliabilityCsv from '../../../../eval/results/holdout_reliability.csv?raw';

/** Turns a simple CSV (no quoted commas) into one object per row, keyed by the header. */
function parseCsv(text: string): Record<string, string>[] {
  const [header, ...rows] = text.trim().split(/\r?\n/);
  const keys = header.split(',');
  return rows.map((row) => {
    const cells = row.split(',');
    return Object.fromEntries(keys.map((key, i) => [key, cells[i] ?? '']));
  });
}

/** A number with its 95% bootstrap range, e.g. accuracy 0.98 (0.97 to 0.99). */
export interface Ranged {
  value: number;
  low: number;
  high: number;
}

export type SystemId = 'engine-v3' | 'engine-v2' | 'engine-v1' | 'B1' | 'B0';
export type FaultKind = 'all' | 'power' | 'network' | 'meter_fault' | 'tamper';

/** One row of results/holdout.csv: one system, on one layout, for one fault type. */
export interface HoldoutRow {
  layout: string;
  system: SystemId;
  fault: FaultKind;
  runs: number;
  accuracy: Ranged;
  cost: Ranged;
  wastedVisits: Ranged;
  /** Seconds to the right verdict. Null when the system was never right. */
  medianSeconds: number | null;
  p90Seconds: number | null;
}

/** Engine v3 first, so the best result reads first. */
export const SYSTEMS: { id: SystemId; name: string; what: string }[] = [
  { id: 'engine-v3', name: 'Engine v3', what: 'Model plus four fixes (ships)' },
  { id: 'engine-v2', name: 'Engine v2', what: 'Learned model (naive Bayes)' },
  { id: 'engine-v1', name: 'Engine v1', what: 'Hand-written rules' },
  { id: 'B1', name: 'B1 baseline', what: 'Outage API, then a technician' },
  { id: 'B0', name: 'B0 baseline', what: 'Technician after 15 min silent' },
];

export const FAULTS: { id: FaultKind; label: string }[] = [
  { id: 'all', label: 'All faults' },
  { id: 'power', label: 'Power' },
  { id: 'network', label: 'Network' },
  { id: 'meter_fault', label: 'Meter fault' },
  { id: 'tamper', label: 'Tamper' },
];

export const LAYOUTS = ['42', '9001', '31337'];

const num = (text: string) => Number(text);
/** Seconds to the right verdict; the eval writes "nan" when a system was never right. */
const orNull = (text: string) => {
  const value = Number(text);
  return text === '' || Number.isNaN(value) ? null : value;
};
const ranged = (row: Record<string, string>, key: string): Ranged => ({
  value: num(row[key]),
  low: num(row[`${key}_low`]),
  high: num(row[`${key}_high`]),
});

export const HOLDOUT: HoldoutRow[] = parseCsv(holdoutCsv).map((row) => ({
  layout: row.layout,
  system: row.system as SystemId,
  fault: row.kind as FaultKind,
  runs: num(row.runs),
  accuracy: ranged(row, 'accuracy'),
  cost: ranged(row, 'cost'),
  wastedVisits: ranged(row, 'false_dispatches'),
  medianSeconds: orNull(row.median_s),
  p90Seconds: orNull(row.p90_s),
}));

/** The held-out rows for one layout and fault type, in SYSTEMS order. */
export function holdoutFor(layout: string, fault: FaultKind): HoldoutRow[] {
  return SYSTEMS.flatMap(({ id }) =>
    HOLDOUT.filter((r) => r.layout === layout && r.fault === fault && r.system === id),
  );
}

/** One confidence bucket from results/holdout_reliability.csv (engine v3, all layouts). */
export interface ReliabilityBin {
  bucket: string;
  runs: number;
  /** How sure the engine said it was, on average, in this bucket (0 to 1). */
  said: number;
  /** How often it was actually right (0 to 1). */
  right: number;
}

export const RELIABILITY: ReliabilityBin[] = parseCsv(reliabilityCsv).map((row) => ({
  bucket: row.confidence,
  runs: num(row.runs),
  said: num(row.said),
  right: num(row.right),
}));

/** What each ablation removes, in plain words. The eval names them after the engine's clues. */
const CLUE_NAMES: Record<string, string> = {
  'all clues': 'All clues (no change)',
  'without size': 'Without cluster size',
  'without worst_transformer': 'Without worst transformer',
  'without spread_across': 'Without transformer spread',
  'without burst': 'Without burst',
  'without detached': 'Without last gasp',
  'without duration': 'Without silence duration',
  'without outage': 'Without Outage API',
  'without location': 'Without Location Verification',
};

/** One row of results/ablations.csv: engine v3 retrained with one clue removed. */
export interface AblationRow {
  variant: string;
  name: string;
  accuracy: number;
  cost: number;
  wastedVisits: number;
}

export const ABLATIONS: AblationRow[] = parseCsv(ablationsCsv).map((row) => ({
  variant: row.variant,
  name: CLUE_NAMES[row.variant] ?? row.variant,
  accuracy: num(row.accuracy),
  cost: num(row.cost_per_run),
  wastedVisits: num(row.false_dispatches_per_run),
}));
