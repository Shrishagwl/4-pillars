/**
 * Design concept: Telstra control room + outage desk.
 *
 * Two workspaces over the same live data and the same selection:
 *   Control room  what is happening, where, how bad, does someone need to act (map first)
 *   Outage desk   what needs attention, why the engine thinks so, what has been done (queue first)
 *
 * Colour follows Telstra's own pages (telstra.com, Able design system): white and sand
 * (#FBF8F3) surfaces, navy ink, blue only for actions and selection, a navy pill for the active
 * view. State colours (Able critical / moderate) only appear as a small dot next to a word, so
 * the abnormal stands out because everything else is calm (ISA-101), and never by colour alone.
 *
 * Nothing here is invented: no owners, restoration times or crews, because the system doesn't
 * track them. Open with ?concept on the dev server.
 */
import { type KeyboardEvent, useEffect, useState } from 'react';
import { CauseMark } from '../components/CauseMark.tsx';
import { IncidentTimeline } from '../components/IncidentTimeline.tsx';
import { MeterMap } from '../components/MeterMap.tsx';
import { FROM_TELSTRA } from '../components/TelstraSignals.tsx';
import type { Action, ClosedIncident, Incident, Meter } from '../types.ts';
import { ACTION_TEXT, actionSentence, CAUSE_STYLE, humanise, recheckAt } from '../utils/causes.ts';
import { savedDollars } from '../utils/costs.ts';
import {
  clockSeconds,
  clockTime,
  clockWithZone,
  count,
  dollars,
  percent,
  splitEvidence,
  timeAgo,
} from '../utils/format.ts';
import './concept.css';

// ---------- shared model ----------

type Priority = 'act' | 'wait' | 'done';
type Workspace = 'room' | 'desk';
type Filter = 'all' | Priority;

// 4. State colours from Telstra's own palette, not a web-component library:
//    Earth 80 (Telstra's warm accent) for "needs action", Sky 40 for "waiting", Sand for done.
const STATE_COLOR: Record<Priority, string> = {
  act: '#f44e1a', // Earth 80
  wait: '#6ccbfe', // Sky 40
  done: '#b9b0a3', // Sand 60, a step darker so the dot is visible on white
};
const STATE_WORD: Record<Priority, string> = {
  act: 'Needs action',
  wait: 'Waiting',
  done: 'Handled',
};
const WAITING: Action[] = ['HOLD_AND_RECHECK', 'WAIT_FOR_NETWORK'];
const INK = '#131a35';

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
  closed: ClosedIncident[];
  now: number;
  live: boolean;
  isDone: (id: string) => boolean;
  doneText: (incident: Incident) => string;
  onAct: (id: string) => void;
}

interface Shared extends Props {
  ranked: Incident[];
  priorityOf: (i: Incident) => Priority;
  selected: Incident | undefined;
  select: (id: string) => void;
  goTo: (w: Workspace, id?: string) => void;
}

// ---------- shell ----------

export function ConceptPage(props: Props) {
  const { incidents, isDone, live, now } = props;
  const [workspace, setWorkspace] = useState<Workspace>('room');
  const [picked, setPicked] = useState<string | undefined>();
  const [query, setQuery] = useState('');

  const priorityOf = (i: Incident): Priority =>
    isDone(i.incidentId) ? 'done' : WAITING.includes(i.action) ? 'wait' : 'act';
  const order: Record<Priority, number> = { act: 0, wait: 1, done: 2 };
  const q = query.trim().toLowerCase();
  const ranked = [...incidents]
    .filter(
      (i) =>
        !q ||
        i.suburb.toLowerCase().includes(q) ||
        i.incidentId.toLowerCase().includes(q) ||
        i.transformerIds.some((t) => t.toLowerCase().includes(q)) ||
        i.meterIds.some((m) => m.toLowerCase().includes(q)),
    )
    .sort(
      (a, b) =>
        order[priorityOf(a)] - order[priorityOf(b)] ||
        b.meterCount - a.meterCount ||
        b.openedAt.localeCompare(a.openedAt),
    );
  // The selection follows the incident id, so a re-sort from a live update never swaps it.
  const selected = ranked.find((i) => i.incidentId === picked) ?? ranked[0];
  const goTo = (w: Workspace, id?: string) => {
    if (id) setPicked(id);
    setWorkspace(w);
  };

  // 1 / 2 switch workspace (not while typing in the search box).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === '1') setWorkspace('room');
      if (e.key === '2') setWorkspace('desk');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  let lastChange = '';
  for (const i of incidents)
    if (Date.parse(i.updatedAt) > Date.parse(lastChange || '0')) lastChange = i.updatedAt;
  const shared: Shared = { ...props, ranked, priorityOf, selected, select: setPicked, goTo };

  return (
    <div className="tx">
      <header className="tx-bar">
        <div className="tx-lockup">
          <img src="/brand/telstra-logo.png" alt="Telstra" />
          <span className="tx-lockup__name">4 Pillars</span>
        </div>
        <nav className="tx-switch" aria-label="Workspace">
          <button
            type="button"
            className={workspace === 'room' ? 'is-on' : undefined}
            onClick={() => setWorkspace('room')}
          >
            Control room <kbd>1</kbd>
          </button>
          <button
            type="button"
            className={workspace === 'desk' ? 'is-on' : undefined}
            onClick={() => setWorkspace('desk')}
          >
            Outage desk <kbd>2</kbd>
          </button>
        </nav>
        <label className="tx-search">
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
            <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <path
              d="M11 11l3.5 3.5"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
          <input
            type="search"
            placeholder="Suburb, incident, transformer or meter"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <span className={`tx-fresh${live ? '' : ' tx-fresh--down'}`} role="status">
          <i aria-hidden="true" />
          <span>
            {live ? 'Live' : 'Not live'}
            <small>
              {lastChange
                ? `last change ${clockSeconds(lastChange)}`
                : clockWithZone(new Date(now))}
            </small>
          </span>
        </span>
      </header>

      {workspace === 'room' ? <ControlRoom {...shared} /> : <OutageDesk {...shared} />}
    </div>
  );
}

// ---------- control room ----------

function ControlRoom(s: Shared) {
  const { meters, ranked, priorityOf, selected } = s;
  const counts = { act: 0, wait: 0, done: 0 };
  for (const i of ranked) counts[priorityOf(i)]++;
  const silent = ranked.reduce((n, i) => n + i.meterCount, 0);

  // Area health: every suburb with its meters, how many are silent and its worst state.
  const areas = new Map<
    string,
    { meters: number; silent: number; worst: Priority | null; top?: Incident }
  >();
  for (const m of meters) {
    const a = areas.get(m.suburb) ?? { meters: 0, silent: 0, worst: null };
    a.meters++;
    areas.set(m.suburb, a);
  }
  const rank: Record<Priority, number> = { act: 0, wait: 1, done: 2 };
  for (const i of ranked) {
    const a = areas.get(i.suburb);
    if (!a) continue;
    a.silent += i.meterCount;
    const p = priorityOf(i);
    if (a.worst === null || rank[p] < rank[a.worst]) {
      a.worst = p;
      a.top = i;
    }
  }
  const areaRows = [...areas.entries()].sort(
    (x, y) =>
      (x[1].worst === null ? 9 : rank[x[1].worst]) - (y[1].worst === null ? 9 : rank[y[1].worst]) ||
      y[1].silent - x[1].silent,
  );

  return (
    <div className="tx-room">
      <section className="tx-strip" aria-label="Right now">
        <Stat n={counts.act} label="need action" state={counts.act ? 'act' : null} />
        <Stat n={counts.wait} label="waiting" state={counts.wait ? 'wait' : null} />
        <Stat n={counts.done} label="handled" state={null} />
        <span className="tx-strip__rule" />
        <span>
          <b className="tx-mono">{count(silent)}</b> of {count(meters.length)} meters silent{' '}
          <span className="tx-dim">({percent(silent / Math.max(meters.length, 1))})</span>
        </span>
        <span>
          <b className="tx-mono">{areaRows.filter(([, a]) => a.silent > 0).length}</b> of{' '}
          {areas.size} areas affected
        </span>
      </section>

      <div className="tx-room__grid">
        <aside className="tx-panel tx-areas" aria-label="Areas">
          <h2 className="tx-h">Areas</h2>
          <ul>
            {areaRows.map(([name, a]) => (
              <li key={name}>
                <button
                  type="button"
                  className={`tx-area${a.top && a.top === selected ? ' is-on' : ''}`}
                  disabled={!a.top}
                  onClick={() => a.top && s.select(a.top.incidentId)}
                >
                  <span className="tx-area__name">
                    {a.worst ? <Dot state={a.worst} /> : <Dot state={null} />}
                    {name}
                  </span>
                  <span className="tx-mono tx-dim">
                    {a.silent > 0 ? `${count(a.silent)} silent` : 'normal'}
                  </span>
                  <span className="tx-area__bar" aria-hidden="true">
                    <span
                      style={{
                        width: `${Math.min(100, (a.silent / Math.max(a.meters, 1)) * 100)}%`,
                        background: a.worst ? STATE_COLOR[a.worst] : 'transparent',
                      }}
                    />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="tx-panel tx-canvas" aria-label="Map">
          <MeterMap
            meters={meters}
            incidents={ranked}
            selectedId={selected?.incidentId}
            onSelect={s.select}
            colorOf={(i) => STATE_COLOR[priorityOf(i)]}
          />
          <ul className="tx-maplegend" aria-label="Legend">
            <li>
              <Dot state="act" /> Needs action
            </li>
            <li>
              <Dot state="wait" /> Waiting
            </li>
            <li>
              <Dot state="done" /> Handled
            </li>
            <li>
              <span className="tx-dot tx-dot--meter" /> Meter reporting
            </li>
          </ul>
        </section>

        <aside className="tx-panel tx-inspect" aria-label="Selected incident">
          {selected ? (
            <Inspect s={s} incident={selected} />
          ) : (
            <p className="tx-empty">All meters are reporting. Nothing needs attention.</p>
          )}
        </aside>

        <section className="tx-panel tx-feed" aria-label="Live events">
          <h2 className="tx-h">Events</h2>
          <EventFeed s={s} />
        </section>
      </div>
    </div>
  );
}

function Inspect({ s, incident }: { s: Shared; incident: Incident }) {
  const p = s.priorityOf(incident);
  const sig = signalsOf(incident);
  return (
    <div className="tx-inspect__body">
      <p className="tx-meta">
        <State state={p} />
        <span className="tx-mono">{incident.incidentId}</span>· {timeAgo(incident.openedAt, s.now)}
      </p>
      <h2 className="tx-title">{incident.suburb}</h2>
      <p className="tx-cause-line">
        <CauseMark cause={incident.cause} color={INK} />
        {CAUSE_STYLE[incident.cause].label}{' '}
        <span className="tx-mono">{percent(incident.confidence)}</span>
        <span className="tx-dim">
          {' '}
          · {incident.meterCount} {incident.meterCount === 1 ? 'meter' : 'meters'} · transformer{' '}
          {incident.transformerIds.join(', ')}
        </span>
      </p>
      <p className="tx-rec">{actionSentence(incident)}</p>
      <div className="tx-sigs">
        <SignalTag name="Loss of Connectivity" short="LoC" state={sig.loc} title={sig.text.loc} />
        <SignalTag name="Network Availability" short="NA" state={sig.na} title={sig.text.na} />
        <SignalTag name="Location Verification" short="LV" state={sig.lv} title={sig.text.lv} />
      </div>
      <div className="tx-row-actions">
        <button
          type="button"
          className="tx-btn tx-btn--primary"
          onClick={() => s.onAct(incident.incidentId)}
          disabled={p === 'done'}
        >
          {p === 'done' ? s.doneText(incident) : ACTION_TEXT[incident.action].button}
        </button>
        <button
          type="button"
          className="tx-btn"
          onClick={() => s.goTo('desk', incident.incidentId)}
        >
          Investigate
        </button>
      </div>
    </div>
  );
}

interface FeedItem {
  at: string;
  id: string;
  text: string;
  state: Priority | null;
}

function EventFeed({ s }: { s: Shared }) {
  // Built from what the backend actually reports: openings, the latest verdict, closures.
  const items: FeedItem[] = [];
  for (const i of s.ranked) {
    items.push({
      at: i.openedAt,
      id: i.incidentId,
      text: `${i.suburb}: ${i.meterCount} meters went quiet`,
      state: null,
    });
    if (i.updatedAt !== i.openedAt) {
      items.push({
        at: i.updatedAt,
        id: i.incidentId,
        text: `${i.suburb}: ${CAUSE_STYLE[i.cause].label.toLowerCase()} ${percent(i.confidence)}, ${ACTION_TEXT[i.action].button.toLowerCase()}`,
        state: s.priorityOf(i),
      });
    }
  }
  for (const c of s.closed) {
    items.push({
      at: c.closedAt,
      id: c.incidentId,
      text: `${c.suburb}: closed, ${c.closeReason ?? 'meters back'}`,
      state: 'done',
    });
  }
  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (items.length === 0) return <p className="tx-empty">No events in the last hour.</p>;
  return (
    <ol className="tx-feed__list">
      {items.slice(0, 40).map((e) => (
        <li key={`${e.id}-${e.at}-${e.text}`}>
          <time className="tx-mono tx-dim" dateTime={e.at}>
            {clockSeconds(e.at)}
          </time>
          {e.state ? <Dot state={e.state} /> : <span className="tx-dot tx-dot--meter" />}
          <button
            type="button"
            className="tx-link"
            onClick={() => s.ranked.some((i) => i.incidentId === e.id) && s.select(e.id)}
          >
            <span className="tx-mono">{e.id}</span> {e.text}
          </button>
        </li>
      ))}
    </ol>
  );
}

// ---------- outage desk ----------

function OutageDesk(s: Shared) {
  const { ranked, priorityOf, selected } = s;
  const [filter, setFilter] = useState<Filter>('all');
  const shown = filter === 'all' ? ranked : ranked.filter((i) => priorityOf(i) === filter);
  const counts = { all: ranked.length, act: 0, wait: 0, done: 0 };
  for (const i of ranked) counts[priorityOf(i)]++;

  const onQueueKey = (e: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[e.key];
    if (!step || shown.length === 0) return;
    e.preventDefault();
    const at = shown.findIndex((i) => i === selected);
    const next = shown[Math.min(shown.length - 1, Math.max(0, at + step))];
    s.select(next.incidentId);
    document.getElementById(`q-${next.incidentId}`)?.focus();
  };

  return (
    <div className="tx-desk">
      <aside className="tx-panel tx-queue" aria-label="Incident queue">
        <div className="tx-queue__head">
          <h2 className="tx-h">Queue</h2>
          <fieldset className="tx-filters" aria-label="Filter by state">
            {(['all', 'act', 'wait', 'done'] as Filter[]).map((f) => (
              <button
                key={f}
                type="button"
                className={filter === f ? 'is-on' : undefined}
                onClick={() => setFilter(f)}
              >
                {f === 'all' ? 'All' : STATE_WORD[f]} <span className="tx-mono">{counts[f]}</span>
              </button>
            ))}
          </fieldset>
        </div>
        <ol onKeyDown={onQueueKey}>
          {shown.map((i) => {
            const p = priorityOf(i);
            return (
              <li key={i.incidentId}>
                <button
                  id={`q-${i.incidentId}`}
                  type="button"
                  className={`tx-q${i === selected ? ' is-on' : ''}${p === 'done' ? ' is-done' : ''}`}
                  onClick={() => s.select(i.incidentId)}
                >
                  <span className="tx-q__top">
                    <State state={p} />
                    <span className="tx-mono tx-dim">{clockTime(i.openedAt)}</span>
                  </span>
                  <span className="tx-q__title">{i.suburb}</span>
                  <span className="tx-q__line">
                    <CauseMark cause={i.cause} color={INK} />
                    {CAUSE_STYLE[i.cause].label}
                    <span className="tx-mono"> {percent(i.confidence)}</span>
                    <span className="tx-dim">
                      {' '}
                      · {i.meterCount} {i.meterCount === 1 ? 'meter' : 'meters'}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
          {shown.length === 0 && <li className="tx-empty">Nothing here.</li>}
        </ol>
        <p className="tx-hint">
          <kbd>j</kbd> <kbd>k</kbd> move · <kbd>1</kbd> <kbd>2</kbd> workspace
        </p>
      </aside>

      {selected ? (
        <>
          <Investigation s={s} incident={selected} />
          <Context s={s} incident={selected} />
        </>
      ) : (
        <section className="tx-panel tx-investigate tx-investigate--empty">
          <p className="tx-empty">All meters are reporting. Nothing needs attention.</p>
        </section>
      )}
    </div>
  );
}

function Investigation({ s, incident }: { s: Shared; incident: Incident }) {
  const p = s.priorityOf(incident);
  const held = incident.action === 'HOLD_AND_RECHECK';
  const saved = savedDollars(incident);
  const telstra = incident.evidence.map(splitEvidence).filter((e) => e.label in FROM_TELSTRA);
  const engine = incident.evidence.map(splitEvidence).filter((e) => !(e.label in FROM_TELSTRA));
  return (
    <section className="tx-panel tx-investigate" aria-label="Investigation">
      <header className="tx-investigate__head">
        <p className="tx-meta">
          <State state={p} />
          <span className="tx-mono">{incident.incidentId}</span>· opened{' '}
          {clockWithZone(incident.openedAt)}· {timeAgo(incident.openedAt, s.now)}
        </p>
        <h1 className="tx-title tx-title--big">
          {incident.suburb} {CAUSE_STYLE[incident.cause].label.toLowerCase()}
        </h1>
      </header>

      <div className="tx-decide">
        <span className="tx-label">Recommended</span>
        <p className="tx-decide__what">{actionSentence(incident)}</p>
        <p className="tx-dim">
          {CAUSE_STYLE[incident.cause].label}, {percent(incident.confidence)} sure
          {held ? `. Rechecks at ${clockWithZone(recheckAt(incident))}` : ''}
          {saved > 0
            ? `. Expected saving ${dollars(saved)} vs. a technician to each silent transformer.`
            : '.'}
        </p>
        <div className="tx-row-actions">
          <button
            type="button"
            className="tx-btn tx-btn--primary"
            onClick={() => s.onAct(incident.incidentId)}
            disabled={p === 'done'}
          >
            {p === 'done' ? s.doneText(incident) : ACTION_TEXT[incident.action].button}
          </button>
          <button
            type="button"
            className="tx-btn"
            onClick={() => s.goTo('room', incident.incidentId)}
          >
            Show in control room
          </button>
        </div>
      </div>

      <h2 className="tx-h">What Telstra's network said</h2>
      <dl className="tx-kv">
        {telstra.map((e) => (
          <div key={e.label}>
            <dt>{FROM_TELSTRA[e.label]}</dt>
            <dd>{e.detail}</dd>
          </div>
        ))}
      </dl>

      <h2 className="tx-h">How the engine read it</h2>
      <dl className="tx-kv">
        {engine.map((e) => (
          <div key={e.label}>
            <dt>{e.label}</dt>
            <dd>{humanise(e.detail)}</dd>
          </div>
        ))}
      </dl>

      <IncidentTimeline
        incident={incident}
        refreshKey={`${incident.updatedAt}|${s.doneText(incident)}`}
      />
    </section>
  );
}

function Context({ s, incident }: { s: Shared; incident: Incident }) {
  const affected = s.meters.filter((m) => incident.meterIds.includes(m.meterId));
  const byTransformer = new Map<string, number>();
  for (const m of affected)
    byTransformer.set(m.transformerId, (byTransformer.get(m.transformerId) ?? 0) + 1);
  const onTransformer = new Map<string, number>();
  for (const m of s.meters)
    onTransformer.set(m.transformerId, (onTransformer.get(m.transformerId) ?? 0) + 1);
  const related = s.ranked.filter(
    (i) =>
      i !== incident &&
      (i.suburb === incident.suburb ||
        i.transformerIds.some((t) => incident.transformerIds.includes(t))),
  );
  return (
    <aside className="tx-panel tx-context" aria-label="Context">
      <div className="tx-context__map">
        <MeterMap
          key={incident.incidentId}
          meters={s.meters}
          incidents={s.ranked}
          selectedId={incident.incidentId}
          focusId={incident.incidentId}
          colorOf={(i) => STATE_COLOR[s.priorityOf(i)]}
        />
      </div>
      <div className="tx-context__body">
        <h2 className="tx-h">Affected</h2>
        <dl className="tx-kv tx-kv--tight">
          {[...byTransformer.entries()].map(([t, n]) => (
            <div key={t}>
              <dt className="tx-mono">{t}</dt>
              <dd>
                {n} of {onTransformer.get(t) ?? n} meters silent
              </dd>
            </div>
          ))}
        </dl>
        <p className="tx-meters tx-mono">
          {affected
            .slice(0, 12)
            .map((m) => m.meterId)
            .join('  ')}
          {affected.length > 12 && <span className="tx-dim"> and {affected.length - 12} more</span>}
        </p>

        <h2 className="tx-h">Related</h2>
        {related.length === 0 ? (
          <p className="tx-dim tx-small">No other open incidents in {incident.suburb}.</p>
        ) : (
          <ul className="tx-related">
            {related.map((i) => (
              <li key={i.incidentId}>
                <button type="button" className="tx-link" onClick={() => s.select(i.incidentId)}>
                  <Dot state={s.priorityOf(i)} />
                  <span className="tx-mono">{i.incidentId}</span>{' '}
                  {CAUSE_STYLE[i.cause].label.toLowerCase()}, {i.meterCount}{' '}
                  {i.meterCount === 1 ? 'meter' : 'meters'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

// ---------- small parts ----------

function Dot({ state }: { state: Priority | null }) {
  return (
    <span
      className="tx-dot"
      style={{ background: state ? STATE_COLOR[state] : '#c9cad2' }}
      aria-hidden="true"
    />
  );
}

function State({ state }: { state: Priority }) {
  return (
    <span className={`tx-state tx-state--${state}`}>
      <Dot state={state} />
      {STATE_WORD[state]}
    </span>
  );
}

function Stat({ n, label, state }: { n: number; label: string; state: Priority | null }) {
  return (
    <span className="tx-stat">
      {state && <Dot state={state} />}
      <b className="tx-mono">{n}</b> {label}
    </span>
  );
}

function SignalTag(props: { name: string; short: string; state: Signal; title: string }) {
  const word = {
    normal: 'answered',
    notable: 'changes the verdict',
    pending: 'no answer yet',
    unasked: 'not asked',
  }[props.state];
  return (
    <span className={`tx-sig tx-sig--${props.state}`} title={props.title}>
      <b>{props.short}</b>
      <span>
        {props.name}
        <small>{word}</small>
      </span>
    </span>
  );
}
