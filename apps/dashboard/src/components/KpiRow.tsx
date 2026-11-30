import type { Incident, Meter } from '../types.ts';
import { savedDollars } from '../utils/costs.ts';
import { count, dollars, duration, percent } from '../utils/format.ts';

interface Props {
  meters: Meter[];
  incidents: Incident[];
  now: number;
}

/**
 * The numbers across the top of the Overview, as one line of text rather than a row of stat
 * cards (the most template-looking thing a dashboard can have). The map and the verdict are the
 * job; these are context. A saving is only shown when there is one.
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

  const late = !none && avgVerdict >= 300_000;
  return (
    <p className="status-line">
      <span>
        <b>{incidents.length}</b> open {incidents.length === 1 ? 'incident' : 'incidents'}
        {lastHour.length > 0 && (
          <span className="muted"> ({lastHour.length} in the last hour)</span>
        )}
      </span>
      <span>
        <b>{count(silent)}</b> of {count(meters.length)} meters silent
        <span className="muted"> ({percent(silent / Math.max(meters.length, 1))})</span>
      </span>
      {!none && (
        <span className={late ? 'status-line__warn' : undefined}>
          first verdict <b>{duration(avgVerdict)}</b> after Telstra's first report
          <span className="muted"> (target under 5 min)</span>
        </span>
      )}
      {saved > 0 && (
        <span>
          <b>{dollars(saved)}</b> expected saving
          <span className="muted"> vs. a technician per silent transformer</span>
        </span>
      )}
    </p>
  );
}
