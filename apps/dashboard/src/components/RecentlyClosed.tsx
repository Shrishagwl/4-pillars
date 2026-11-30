import type { ClosedIncident } from '../types.ts';
import { CAUSE_STYLE } from '../utils/causes.ts';
import { clockWithZone } from '../utils/format.ts';
import { CauseMark } from './CauseMark.tsx';

/**
 * Incidents the engine closed in the last hour, with when and why. Without this they just
 * vanished from the map, which an outage desk would read as "lost".
 */
export function RecentlyClosed({ closed }: { closed: ClosedIncident[] }) {
  if (closed.length === 0) return null;
  return (
    <section className="closed-list" aria-label="Recently closed incidents">
      <h3 className="eyebrow eyebrow--caps">Closed in the last hour</h3>
      <ul>
        {closed.map((c) => (
          <li key={c.incidentId} className="closed-list__row">
            <CauseMark cause={c.cause} size={10} />
            <span className="closed-list__text">
              <span>
                <strong>{c.suburb}</strong>{' '}
                <span className="muted small">
                  {CAUSE_STYLE[c.cause].label} · <span className="mono">{c.incidentId}</span>
                </span>
              </span>
              <span className="muted small">
                Closed {clockWithZone(c.closedAt)}
                {c.closeReason ? ` · ${c.closeReason}` : ''}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
