import type { Incident, Meter } from '../types.ts';
import { savedDollars } from '../utils/costs.ts';
import { count, dollars, duration, percent } from '../utils/format.ts';

interface Props {
  meters: Meter[];
  incidents: Incident[];
  now: number;
}

/**
 * The status strip across the top of the Overview. One quiet line, not four loud cards: the map
 * and the verdict are the job, these numbers are context. Numbers lead, labels stay small.
 */
export function KpiRow({ meters, incidents, now }: Props) {
  const lastHour = incidents.filter((i) => now - new Date(i.openedAt).getTime() < 3_600_000);
  const silent = incidents.reduce((sum, i) => sum + i.meterCount, 0);
  // First Loss of Connectivity report -> first verdict. Not the latest update: a held meter's
  // action changes 15 minutes in on purpose, and that isn't the engine being slow to decide.
  const verdictTimes = incidents.map(
    (i) => new Date(i.firstVerdictAt ?? i.updatedAt).getTime() - new Date(i.openedAt).getTime(),
  );
  const avgVerdict = verdictTimes.reduce((a, b) => a + b, 0) / Math.max(verdictTimes.length, 1);
  const saved = incidents.reduce((sum, i) => sum + savedDollars(i), 0);
  const none = incidents.length === 0;

  return (
    <section className="kpi-row" aria-label="Key numbers">
      <Kpi
        label="Open incidents"
        value={String(incidents.length)}
        note={lastHour.length > 0 ? `${lastHour.length} new in the last hour` : undefined}
      />
      <Kpi
        label="Meters silent"
        value={count(silent)}
        note={`${percent(silent / Math.max(meters.length, 1))} of ${count(meters.length)}`}
      />
      <Kpi
        label="First verdict after Telstra reported the first meter"
        value={none ? '–' : duration(avgVerdict)}
        note={none ? undefined : 'average · target under 5 min'}
        tone={!none && avgVerdict >= 300_000 ? 'warn' : undefined}
      />
      <Kpi
        label="Saved vs. a technician per silent transformer"
        value={dollars(saved)}
        note={none ? undefined : 'expected, using the engine’s cost model'}
      />
    </section>
  );
}

interface KpiProps {
  label: string;
  value: string;
  note?: string;
  tone?: 'warn';
}

function Kpi({ label, value, note, tone }: KpiProps) {
  return (
    <div className="kpi">
      <span className="kpi__value">{value}</span>
      <span className="kpi__label">{label}</span>
      {note && <span className={`kpi__note${tone ? ` kpi__note--${tone}` : ''}`}>{note}</span>}
    </div>
  );
}
