/**
 * Design concept: an outage desk built on high-performance HMI rules (ISA-101), the standard
 * real control rooms use. Grey everywhere; colour only means "this needs attention":
 *   red   = an action is waiting on the operator
 *   amber = the engine is waiting (a hold, or Telstra's network)
 *   grey  = normal or already handled
 * The cause is carried by a shape and a word, never by colour alone. The main element is a
 * priority-ranked alarm list (like a control-room alarm summary); the map is secondary.
 *
 * Open it with ?concept on the dev server. Same live data and actions as the normal pages.
 */
import { useState } from 'react';
import { CauseMark } from '../components/CauseMark.tsx';
import { IncidentTimeline } from '../components/IncidentTimeline.tsx';
import { MeterMap } from '../components/MeterMap.tsx';
import { FROM_TELSTRA } from '../components/TelstraSignals.tsx';
import type { Action, Incident, Meter } from '../types.ts';
import { ACTION_TEXT, actionSentence, CAUSE_STYLE, recheckAt } from '../utils/causes.ts';
import { clockTime, clockWithZone, count, splitEvidence, timeAgo } from '../utils/format.ts';
import './concept.css';

type Priority = 'act' | 'wait' | 'done';

const PRIORITY_COLOR: Record<Priority, string> = {
  act: '#c4161c', // the only strong colour on the page
  wait: '#b7791f',
  done: '#8a8f98',
};

const PRIORITY_WORD: Record<Priority, string> = {
  act: 'Needs you',
  wait: 'Waiting',
  done: 'Handled',
};

const WAITING: Action[] = ['HOLD_AND_RECHECK', 'WAIT_FOR_NETWORK'];
const INK = '#3d4350';

interface Props {
  meters: Meter[];
  incidents: Incident[];
  now: number;
  live: boolean;
  isDone: (id: string) => boolean;
  doneText: (incident: Incident) => string;
  onAct: (id: string) => void;
}

export function ConceptPage(props: Props) {
  const { meters, incidents, now, live, isDone } = props;

  const priorityOf = (i: Incident): Priority =>
    isDone(i.incidentId) ? 'done' : WAITING.includes(i.action) ? 'wait' : 'act';

  // Needs-you first, then waiting, then handled; biggest first inside each group.
  const order: Record<Priority, number> = { act: 0, wait: 1, done: 2 };
  const ranked = [...incidents].sort(
    (a, b) =>
      order[priorityOf(a)] - order[priorityOf(b)] ||
      b.meterCount - a.meterCount ||
      b.openedAt.localeCompare(a.openedAt),
  );

  const [picked, setPicked] = useState<string | undefined>();
  const selected = ranked.find((i) => i.incidentId === picked) ?? ranked[0];
  const counts = { act: 0, wait: 0, done: 0 };
  for (const i of ranked) counts[priorityOf(i)]++;
  const silent = incidents.reduce((n, i) => n + i.meterCount, 0);

  return (
    <div className="concept">
      <header className="cx-bar">
        <span className="cx-brand">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <rect x="2" y="4" width="3.5" height="16" />
            <rect x="7.5" y="4" width="3.5" height="16" />
            <rect x="13" y="4" width="3.5" height="16" />
            <rect x="18.5" y="4" width="3.5" height="16" />
            <rect x="1" y="2" width="22" height="1.6" />
            <rect x="1" y="20.4" width="22" height="1.6" />
          </svg>
          4 Pillars <span className="cx-dim">outage desk</span>
        </span>
        <span className="cx-counts">
          <Count n={counts.act} label="need you" priority="act" />
          <Count n={counts.wait} label="waiting" priority="wait" />
          <Count n={counts.done} label="handled" priority="done" />
          <span className="cx-dim">
            {count(silent)} of {count(meters.length)} meters silent
          </span>
        </span>
        <span className={`cx-live${live ? '' : ' cx-live--down'}`}>
          <i aria-hidden="true" />
          {live ? 'Live' : 'Not live'} · {clockWithZone(new Date(now))}
        </span>
      </header>

      <main className="cx-main">
        <section className="cx-alarms" aria-label="Incidents by priority">
          <div className="cx-alarms__head">
            <span />
            <span>Opened</span>
            <span>Area</span>
            <span>Likely cause</span>
            <span className="cx-num">Meters</span>
            <span className="cx-num">Sure</span>
            <span>Recommendation</span>
          </div>
          <ol>
            {ranked.map((i) => {
              const p = priorityOf(i);
              return (
                <li key={i.incidentId}>
                  <button
                    type="button"
                    className={`cx-row cx-row--${p}${i === selected ? ' cx-row--on' : ''}`}
                    onClick={() => setPicked(i.incidentId)}
                  >
                    <span
                      className="cx-pri"
                      style={{ background: PRIORITY_COLOR[p] }}
                      title={PRIORITY_WORD[p]}
                    />
                    <span className="cx-mono">{clockTime(i.openedAt)}</span>
                    <span className="cx-area">{i.suburb}</span>
                    <span className="cx-cause">
                      <CauseMark cause={i.cause} color={INK} />
                      {CAUSE_STYLE[i.cause].label}
                    </span>
                    <span className="cx-num cx-mono">{i.meterCount}</span>
                    <span className="cx-num cx-mono">{Math.round(i.confidence * 100)}%</span>
                    <span className="cx-rec">
                      {p === 'done' ? props.doneText(i) : ACTION_TEXT[i.action].button}
                    </span>
                  </button>
                </li>
              );
            })}
            <li className="cx-normal">
              {ranked.length === 0 ? 'All ' : 'All other '}
              <span className="cx-mono">{count(Math.max(meters.length - silent, 0))}</span> meters
              reporting normally.
            </li>
          </ol>
        </section>

        <aside className="cx-side">
          <div className="cx-map">
            <MeterMap
              meters={meters}
              incidents={incidents}
              selectedId={selected?.incidentId}
              onSelect={setPicked}
              colorOf={(i) => PRIORITY_COLOR[priorityOf(i)]}
            />
          </div>
          {selected && (
            <Decision
              incident={selected}
              priority={priorityOf(selected)}
              now={now}
              doneText={props.doneText(selected)}
              onAct={() => props.onAct(selected.incidentId)}
            />
          )}
        </aside>
      </main>
    </div>
  );
}

function Count({ n, label, priority }: { n: number; label: string; priority: Priority }) {
  return (
    <span className={`cx-count${n > 0 ? ` cx-count--${priority}` : ''}`}>
      <b className="cx-mono">{n}</b> {label}
    </span>
  );
}

function Decision(props: {
  incident: Incident;
  priority: Priority;
  now: number;
  doneText: string;
  onAct: () => void;
}) {
  const { incident, priority } = props;
  const why = incident.evidence.map(splitEvidence).filter((e) => e.label in FROM_TELSTRA);
  const held = incident.action === 'HOLD_AND_RECHECK';
  return (
    <section className="cx-decision" aria-label="Decision">
      <p className="cx-dim cx-small">
        <span className="cx-mono">{incident.incidentId}</span> · {incident.suburb} · transformer{' '}
        {incident.transformerIds.join(', ')} · {timeAgo(incident.openedAt, props.now)}
      </p>
      <h2 className="cx-rec-big">{actionSentence(incident)}</h2>
      <p className="cx-small">
        <CauseMark cause={incident.cause} color={INK} /> <b>{CAUSE_STYLE[incident.cause].label}</b>,{' '}
        {Math.round(incident.confidence * 100)}% sure.
        {held && ` Rechecks at ${clockWithZone(recheckAt(incident))}.`}
      </p>
      <button
        type="button"
        className={`cx-act cx-act--${priority}`}
        onClick={props.onAct}
        disabled={priority === 'done'}
      >
        {priority === 'done' ? props.doneText : ACTION_TEXT[incident.action].button}
      </button>

      <h3 className="cx-h">What Telstra's network said</h3>
      <dl className="cx-why">
        {why.map((e) => (
          <div key={e.label}>
            <dt>{FROM_TELSTRA[e.label]}</dt>
            <dd>{e.detail}</dd>
          </div>
        ))}
      </dl>

      <IncidentTimeline
        incident={incident}
        refreshKey={`${incident.updatedAt}|${props.doneText}`}
      />
    </section>
  );
}
