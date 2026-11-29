/**
 * Design concept: a Telstra outage desk.
 *
 * Built on Telstra's own design language (the Able system on telstra.com: navy ink #131A35,
 * action blue #0D54FF, critical #D0021B, moderate #EC7201, pill buttons, Telstra Text and
 * Display) and on control-room display rules (ISA-101 high-performance HMI): calm neutral
 * surfaces, colour only for state, never colour alone.
 *
 *   Needs you  critical  an action is waiting on the operator
 *   Waiting    moderate  the engine is waiting (a hold, or Telstra's network)
 *   Handled    neutral   done
 *
 * Telstra's three network APIs are shown on every row, because they are what decides.
 * Open it with ?concept on the dev server. Same live data and actions as the normal pages.
 */
import { useState } from 'react';
import { CauseMark } from '../components/CauseMark.tsx';
import { IncidentTimeline } from '../components/IncidentTimeline.tsx';
import { MeterMap } from '../components/MeterMap.tsx';
import { FROM_TELSTRA } from '../components/TelstraSignals.tsx';
import type { Action, Incident, Meter } from '../types.ts';
import { ACTION_TEXT, actionSentence, CAUSE_STYLE, recheckAt } from '../utils/causes.ts';
import { savedDollars } from '../utils/costs.ts';
import {
  clockTime,
  clockWithZone,
  count,
  dollars,
  splitEvidence,
  timeAgo,
} from '../utils/format.ts';
import './concept.css';

type Priority = 'act' | 'wait' | 'done';

// Telstra Able state colours.
const PRIORITY_COLOR: Record<Priority, string> = {
  act: '#d0021b',
  wait: '#ec7201',
  done: '#a3a3ab',
};

const PRIORITY_WORD: Record<Priority, string> = {
  act: 'Needs you',
  wait: 'Waiting',
  done: 'Handled',
};

const WAITING: Action[] = ['HOLD_AND_RECHECK', 'WAIT_FOR_NETWORK'];
const INK = '#131a35';

/** One Telstra API's answer for an incident, read from the engine's evidence lines. */
type Signal = 'normal' | 'notable' | 'pending' | 'unasked';

interface Signals {
  loc: Signal;
  na: Signal;
  lv: Signal;
  text: Record<'loc' | 'na' | 'lv', string>;
}

function signalsOf(incident: Incident): Signals {
  const lines = new Map(incident.evidence.map(splitEvidence).map((e) => [e.label, e.detail]));
  const na = lines.get('Outage API');
  const lv = lines.get('Location Verification');
  const naState: Signal =
    !na || na.includes('not checked')
      ? 'pending'
      : na.startsWith('outage listed')
        ? 'notable'
        : 'normal';
  const lvState: Signal =
    lv === undefined
      ? 'unasked'
      : lv.includes('not checked')
        ? 'pending'
        : lv.includes('moved')
          ? 'notable'
          : 'normal';
  return {
    loc: 'normal',
    na: naState,
    lv: lvState,
    text: {
      loc: `Loss of Connectivity: ${lines.get('Reason codes') ?? 'reported'}`,
      na: `Network Availability: ${na ?? 'not checked yet'}`,
      lv:
        lv === undefined
          ? 'Location Verification: not asked (only for 3 meters or fewer)'
          : `Location Verification: ${lv}`,
    },
  };
}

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
    <div className="tx">
      <header className="tx-bar">
        <div className="tx-lockup">
          <img src="/brand/telstra-logo.png" alt="Telstra" />
          <span className="tx-lockup__rule" />
          <span className="tx-lockup__name">
            4 Pillars <span>Outage desk</span>
          </span>
        </div>
        <span className={`tx-live${live ? '' : ' tx-live--down'}`} role="status">
          <i aria-hidden="true" />
          {live ? 'Live' : 'Not live'} · {clockWithZone(new Date(now))}
        </span>
      </header>

      <section className="tx-summary" aria-label="Right now">
        <div className={`tx-headline${counts.act ? ' tx-headline--act' : ''}`}>
          <b>{counts.act}</b>
          <span>{counts.act === 1 ? 'incident needs you' : 'incidents need you'}</span>
        </div>
        <dl className="tx-facts">
          <div>
            <dt>Waiting</dt>
            <dd>{counts.wait}</dd>
          </div>
          <div>
            <dt>Handled</dt>
            <dd>{counts.done}</dd>
          </div>
          <div>
            <dt>Meters silent</dt>
            <dd>
              {count(silent)} <span>of {count(meters.length)}</span>
            </dd>
          </div>
        </dl>
      </section>

      <main className="tx-main">
        <section className="tx-list" aria-label="Incidents by priority">
          <div className="tx-list__head">
            <span>Status</span>
            <span>Opened</span>
            <span>Area</span>
            <span>Likely cause</span>
            <span className="tx-num">Meters</span>
            <span title="Telstra Loss of Connectivity, Network Availability, Location Verification">
              Telstra signals
            </span>
            <span>Recommendation</span>
          </div>
          <ol>
            {ranked.map((i) => {
              const p = priorityOf(i);
              const s = signalsOf(i);
              return (
                <li key={i.incidentId}>
                  <button
                    type="button"
                    className={`tx-row tx-row--${p}${i === selected ? ' tx-row--on' : ''}`}
                    onClick={() => setPicked(i.incidentId)}
                  >
                    <span className={`tx-chip tx-chip--${p}`}>{PRIORITY_WORD[p]}</span>
                    <span className="tx-mono tx-dim">{clockTime(i.openedAt)}</span>
                    <span className="tx-area">{i.suburb}</span>
                    <span className="tx-cause">
                      <CauseMark cause={i.cause} color={INK} />
                      {CAUSE_STYLE[i.cause].label}
                      <span className="tx-mono tx-dim"> {Math.round(i.confidence * 100)}%</span>
                    </span>
                    <span className="tx-num tx-mono">{i.meterCount}</span>
                    <span className="tx-signals">
                      <SignalTag name="LoC" state={s.loc} title={s.text.loc} />
                      <SignalTag name="NA" state={s.na} title={s.text.na} />
                      <SignalTag name="LV" state={s.lv} title={s.text.lv} />
                    </span>
                    <span className="tx-rec">
                      {p === 'done' ? props.doneText(i) : ACTION_TEXT[i.action].button}
                    </span>
                  </button>
                </li>
              );
            })}
            <li className="tx-normal">
              <span className="tx-chip tx-chip--ok">Normal</span>
              {ranked.length === 0 ? 'All ' : 'All other '}
              <span className="tx-mono">{count(Math.max(meters.length - silent, 0))}</span> meters
              reporting to Telstra's network as usual.
            </li>
          </ol>
          <p className="tx-legend">
            <SignalTag name="LoC" state="normal" title="" /> answered
            <SignalTag name="NA" state="notable" title="" /> answer that changes the verdict (outage
            listed, SIM moved)
            <SignalTag name="LV" state="pending" title="" /> waiting for an answer
            <SignalTag name="LV" state="unasked" title="" /> not asked
          </p>
        </section>

        <aside className="tx-side">
          <div className="tx-map">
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

function SignalTag({ name, state, title }: { name: string; state: Signal; title: string }) {
  return (
    <span className={`tx-sig tx-sig--${state}`} title={title || undefined}>
      {name}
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
  const saved = savedDollars(incident);
  return (
    <section className="tx-decision" aria-label="Decision">
      <p className="tx-meta">
        <span className={`tx-chip tx-chip--${priority}`}>{PRIORITY_WORD[priority]}</span>
        <span className="tx-mono">{incident.incidentId}</span> · {incident.suburb} · transformer{' '}
        {incident.transformerIds.join(', ')} · {timeAgo(incident.openedAt, props.now)}
      </p>
      <h2 className="tx-rec-big">{actionSentence(incident)}</h2>
      <p className="tx-because">
        <CauseMark cause={incident.cause} color={INK} />
        <b>{CAUSE_STYLE[incident.cause].label}</b>, {Math.round(incident.confidence * 100)}% sure
        {held ? `. Rechecks at ${clockWithZone(recheckAt(incident))}.` : '.'}
      </p>
      <div className="tx-actions">
        <button
          type="button"
          className="tx-button"
          onClick={props.onAct}
          disabled={priority === 'done'}
        >
          {priority === 'done' ? props.doneText : ACTION_TEXT[incident.action].button}
        </button>
        {saved > 0 && (
          <span className="tx-saving">
            Expected saving <b className="tx-mono">{dollars(saved)}</b>
            <span className="tx-saving__note"> vs. a technician to each silent transformer</span>
          </span>
        )}
      </div>

      <h3 className="tx-h">What Telstra's network said</h3>
      <dl className="tx-why">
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
