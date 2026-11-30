import { useEffect, useState } from 'react';
import { fetchHistory, type History, OVERRIDE, UNDO } from '../data/actions.ts';
import type { Action, Cause, Incident } from '../types.ts';
import { ACTION_TEXT, CAUSE_STYLE } from '../utils/causes.ts';
import { clockSeconds } from '../utils/format.ts';

interface Props {
  incident: Incident;
  /** Changes when something happened (a new verdict, an operator action), to fetch again. */
  refreshKey: string;
}

const ENGINE_SAYS: Record<Action, string> = {
  DISPATCH_POWER_CREW: 'recommends a power crew',
  WAIT_FOR_NETWORK: 'recommends waiting for Telstra',
  DISPATCH_METER_TECH: 'recommends a meter technician',
  INVESTIGATE_TAMPER: 'recommends a tamper investigation',
  MANUAL_REVIEW: 'asks an operator to decide',
  HOLD_AND_RECHECK: 'holds it and checks again in 15 min',
};

interface Row {
  at: string;
  who: 'Telstra' | 'Engine' | 'Operator';
  text: string;
}

/**
 * What happened to this incident, in order: when Telstra reported the first meter, each time the
 * engine changed its mind, what the operator did and when it closed. The answer to "what did the
 * system know, when, and who acted?" (from ingest's GET /incidents/:id/history).
 */
export function IncidentTimeline({ incident, refreshKey }: Props) {
  const [history, setHistory] = useState<History | null>(null);
  const id = incident.incidentId;

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey is the reason to refetch
  useEffect(() => {
    let stopped = false;
    fetchHistory(id).then((h) => !stopped && setHistory(h));
    return () => {
      stopped = true;
    };
  }, [id, refreshKey]);

  if (!history) return null; // mock data, or ingest not reachable: nothing to show
  const rows = toRows(incident, history);

  return (
    <section className="card timeline" aria-label="What happened, in order">
      <h3 className="eyebrow eyebrow--caps">What happened, in order</h3>
      <ol className="timeline__list">
        {rows.map((row) => (
          <li
            key={`${row.at}-${row.who}-${row.text}`}
            className={`timeline__row timeline__row--${row.who.toLowerCase()}`}
          >
            <time className="mono" dateTime={row.at}>
              {clockSeconds(row.at)}
            </time>
            <span className="timeline__who">{row.who}</span>
            <span>{row.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function toRows(incident: Incident, history: History): Row[] {
  const rows: Row[] = [
    {
      at: incident.openedAt,
      who: 'Telstra',
      text: 'First meter reported quiet (Loss of Connectivity)',
    },
  ];
  // The engine re-scores every few seconds; only list the times its answer actually changed.
  let last = '';
  for (const v of history.verdicts) {
    const key = `${v.cause}|${v.action}`;
    if (key === last) continue;
    last = key;
    const cause = CAUSE_STYLE[v.cause as Cause]?.label ?? v.cause;
    const says = ENGINE_SAYS[v.action as Action] ?? v.action;
    rows.push({
      at: v.at,
      who: 'Engine',
      text: `${cause}, ${Math.round(v.confidence * 100)}%: ${says}`,
    });
  }
  for (const a of history.actions) {
    const text =
      a.action === UNDO
        ? 'Undid the last action'
        : a.action === 'ASSIGN'
          ? `Assigned to ${a.note ?? 'nobody'}`
          : a.action === OVERRIDE
            ? `Overrode the engine: ${(ACTION_TEXT[a.note as Action]?.done ?? a.note ?? '').toLowerCase()}`
            : (ACTION_TEXT[a.action as Action]?.done ?? a.action);
    rows.push({ at: a.at, who: 'Operator', text });
  }
  if (history.closedAt) {
    rows.push({
      at: history.closedAt,
      who: 'Engine',
      text: `Closed: ${history.closeReason ?? 'meters back'}`,
    });
  }
  return rows.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}
