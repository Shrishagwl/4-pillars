/**
 * Evaluation tab (task 10): how well the engine does, using the eval's results.
 *
 *   - Engine vs the baselines on held-out runs: accuracy, cost per run and the results table.
 *     The layout and fault filters at the top change all of these together.
 *   - Calibration: when the engine says "80% sure", is it right about 80% of the time?
 *   - Ablations: which clues the engine really needs.
 *
 * Every chart has Download SVG / PNG buttons for the video and the write-up. The same charts are
 * also saved to docs/submission/charts by `npm run export-charts -w @4p/dashboard`.
 */
import { useState } from 'react';
import { BarChart } from '../charts/BarChart.tsx';
import { ChartCard } from '../charts/ChartCard.tsx';
import {
  ablationChart,
  accuracyChart,
  calibrationChart,
  costChart,
  niceSeconds,
} from '../charts/evaluationCharts.ts';
import { ReliabilityChart } from '../charts/ReliabilityChart.tsx';
import {
  FAULTS,
  type FaultKind,
  type HoldoutRow,
  holdoutFor,
  LAYOUTS,
  RELIABILITY,
  SYSTEMS,
} from '../data/evalResults.ts';
import { dollars, percent } from '../utils/format.ts';

export function EvaluationPage() {
  const [layout, setLayout] = useState(LAYOUTS[0]);
  const [fault, setFault] = useState<FaultKind>('all');
  const rows = holdoutFor(layout, fault);
  const v3 = rows.find((r) => r.system === 'engine-v3');
  const b0 = rows.find((r) => r.system === 'B0');
  const faultLabel = FAULTS.find((f) => f.id === fault)?.label ?? fault;

  return (
    <main className="page evaluation">
      <div className="page-header">
        <div>
          <h1>Evaluation</h1>
          <p className="muted">
            How the engine did on runs it never saw while it was being built: 200 runs per fault
            type on each of three meter layouts, scored against the digital twin's answer key.
            Brackets are 95% ranges.
          </p>
        </div>
      </div>

      <section className="filter-row" aria-label="Filters">
        <Segmented
          label="Layout"
          options={LAYOUTS.map((id) => ({ id, label: `Layout ${id}` }))}
          value={layout}
          onChange={setLayout}
        />
        <Segmented label="Fault" options={FAULTS} value={fault} onChange={setFault} />
      </section>

      {v3 && b0 && <Headline v3={v3} b0={b0} />}

      <div className="evaluation__pair">
        <ChartCard
          name={`accuracy-layout-${layout}-${fault}`}
          chart={(onTip) => <BarChart {...accuracyChart(rows, layout, faultLabel)} onTip={onTip} />}
        />
        <ChartCard
          name={`cost-per-run-layout-${layout}-${fault}`}
          chart={(onTip) => <BarChart {...costChart(rows, layout, faultLabel)} onTip={onTip} />}
        />
      </div>

      <section className="card">
        <h2 className="card-title">
          Results table: layout {layout}, {faultLabel.toLowerCase()}
        </h2>
        <ResultsTable rows={rows} />
      </section>

      <div className="evaluation__pair">
        <ChartCard
          name="calibration"
          chart={(onTip) => <ReliabilityChart {...calibrationChart()} onTip={onTip} />}
        >
          <p className="muted small chart-card__note">
            Above the line means the engine was right more often than it said. Its "about 78% sure"
            verdicts were right 97% of the time, so it is a little under-confident there. The 12
            verdicts under 70% sure were mostly wrong, which is what low confidence should mean.
          </p>
          <table className="eval-table eval-table--compact">
            <thead>
              <tr>
                <th>Said</th>
                <th>Right</th>
                <th>Runs</th>
              </tr>
            </thead>
            <tbody>
              {RELIABILITY.map((bin) => (
                <tr key={bin.bucket}>
                  <td>{bucketText(bin.bucket)}</td>
                  <td>{percent(bin.right)}</td>
                  <td>{bin.runs.toLocaleString('en-AU')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ChartCard>

        <ChartCard
          name="ablations"
          chart={(onTip) => <BarChart {...ablationChart()} onTip={onTip} />}
        >
          <p className="muted small chart-card__note">
            Each bar is engine v3 retrained with one clue left out. The last-gasp clue matters most,
            then Location Verification. The other clues overlap, so removing any one of them changes
            almost nothing. Cost per run is in the tooltip.
          </p>
        </ChartCard>
      </div>
    </main>
  );
}

function Headline({ v3, b0 }: { v3: HoldoutRow; b0: HoldoutRow }) {
  return (
    <section className="kpi-row" aria-label="Engine v3 against B0">
      <Kpi
        label="Engine v3 accuracy"
        value={percent(v3.accuracy.value)}
        note={`B0 baseline: ${percent(b0.accuracy.value)}`}
      />
      <Kpi
        label="Cost per run"
        value={dollars(v3.cost.value)}
        note={`B0 baseline: ${dollars(b0.cost.value)}`}
      />
      <Kpi
        label="Wasted technician visits per run"
        value={v3.wastedVisits.value.toFixed(2)}
        note={`B0 baseline: ${b0.wastedVisits.value.toFixed(2)}`}
      />
      <Kpi
        label="Median time to the right verdict"
        value={time(v3.medianSeconds)}
        note={`B0 baseline: ${time(b0.medianSeconds)}`}
      />
    </section>
  );
}

function Kpi({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="kpi">
      <span className="kpi__value">{value}</span>
      <span className="kpi__label">{label}</span>
      <span className="kpi__note">{note}</span>
    </div>
  );
}

function ResultsTable({ rows }: { rows: HoldoutRow[] }) {
  return (
    <div className="eval-table__scroll">
      <table className="eval-table">
        <thead>
          <tr>
            <th>System</th>
            <th>Accuracy</th>
            <th>Cost per run</th>
            <th>Wasted visits per run</th>
            <th>Time to right verdict (median)</th>
            <th>90% called within</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const system = SYSTEMS.find((s) => s.id === row.system);
            return (
              <tr key={row.system} className={row.system === 'engine-v3' ? 'is-best' : undefined}>
                <td>
                  <strong>{system?.name}</strong>
                  <span className="muted tiny">{system?.what}</span>
                </td>
                <td>
                  {percent(row.accuracy.value)}{' '}
                  <span className="muted">
                    ({percent(row.accuracy.low)} to {percent(row.accuracy.high)})
                  </span>
                </td>
                <td>
                  {dollars(row.cost.value)}{' '}
                  <span className="muted">
                    ({dollars(row.cost.low)} to {dollars(row.cost.high)})
                  </span>
                </td>
                <td>{row.wastedVisits.value.toFixed(2)}</td>
                <td>{time(row.medianSeconds)}</td>
                <td>{time(row.p90Seconds)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** "0.7-0.8" -> "70 to 80%" */
function bucketText(bucket: string): string {
  const [low, high] = bucket.split('-').map((v) => Math.round(Number(v) * 100));
  return `${low} to ${high}%`;
}

function time(seconds: number | null): string {
  return seconds === null ? 'never right' : niceSeconds(seconds);
}

interface SegmentedProps<T extends string> {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

/** A row of buttons where exactly one is picked, like the Overview's segmented control. */
function Segmented<T extends string>({ label, options, value, onChange }: SegmentedProps<T>) {
  return (
    <fieldset className="filter">
      <legend className="filter__label">{label}</legend>
      <div className="segmented">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={option.id === value}
            className={`segmented__item${option.id === value ? ' segmented__item--active' : ''}`}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
