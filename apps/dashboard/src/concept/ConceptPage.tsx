/**
 * Design concept (?concept): control room + outage desk.
 *
 * Calm and editorial: warm white page, a sand filter band, hairlines between panes, navy text,
 * blue only for the active tab, selection and the one action. Every statement says where it came
 * from and when ("Telstra Network Availability · as of 05:39 AEDT"), the assessment is worded as
 * operators would ("Suspected power fault", "Isolated meter offline", "Cause undetermined"), and
 * nothing claims more than the system knows ("Not confirmed in the field").
 *
 *   Control room  queue | map + event log | evidence by question, recommendation, owner
 *   Outage desk   one table; Open shows the incident's story (answer first, four pillars)
 *
 * Ownership is real: saved through ingest-api's actions (#103) as ASSIGN with the owner as the
 * note, so it survives a refresh and shows in the incident's history.
 */
import { useEffect, useRef, useState } from 'react';
import { CauseMark } from '../components/CauseMark.tsx';
import { MeterMap } from '../components/MeterMap.tsx';
import { fetchHistory, recordAction, type Saved } from '../data/actions.ts';
import type { Action, Cause, ClosedIncident, Incident, Meter } from '../types.ts';
import { ACTION_TEXT, actionSentence, CAUSE_STYLE, humanise, recheckAt } from '../utils/causes.ts';
import { chooseAction } from '../utils/costs.ts';
import {
  clockSeconds,
  clockTime,
  clockWithZone,
  count,
  dollars,
  splitEvidence,
} from '../utils/format.ts';
import { Story } from './StoryPage.tsx';
import './concept.css';

type Priority = 'act' | 'wait' | 'done';
type Workspace = 'room' | 'desk';
type Show = 'all' | Priority | 'unassigned';

const STATUS: Record<Priority, string> = { act: 'Needs action', wait: 'Waiting', done: 'Handled' };
const WAITING: Action[] = ['HOLD_AND_RECHECK', 'WAIT_FOR_NETWORK'];
const OWNERS = [
  'Unassigned',
  'Network desk',
  'Field crews',
  'Meter services',
  'Revenue protection',
];
const MAP_COLOR: Record<Priority, string> = { act: '#f44e1a', wait: '#1a2e61', done: '#a39b8f' };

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

// ---------- reading the engine's evidence in plain words ----------

type Evidence = Map<string, string>;
const evidenceOf = (i: Incident): Evidence =>
  new Map(i.evidence.map(splitEvidence).map((e) => [e.label, e.detail]));

function assessment(i: Incident, ev: Evidence): string {
  if (i.confidence < 0.6) return 'Cause undetermined';
  const sure = i.confidence >= 0.9;
  switch (i.cause) {
    case 'POWER':
      return sure ? 'Power outage' : 'Suspected power fault';
    case 'NETWORK':
      return (ev.get('Outage API') ?? '').startsWith('outage listed')
        ? 'Reported network outage'
        : sure
          ? 'Network outage'
          : 'Suspected network outage';
    case 'METER_FAULT':
      return i.meterCount === 1 ? 'Isolated meter offline' : 'Suspected meter faults';
    default:
      return 'Suspected tampering';
  }
}

function where(i: Incident): string {
  const t = i.transformerIds;
  const ts = t.length <= 2 ? t.join(', ') : `${t[0]} and ${t.length - 1} more`;
  return `${i.suburb} · ${ts}`;
}

function statement(i: Incident, ev: Evidence): string {
  if (i.confidence < 0.6) {
    return "The signals don't point clearly to one cause yet, so an operator should decide. Not confirmed in the field.";
  }
  const listed = (ev.get('Outage API') ?? '').startsWith('outage listed');
  const what: Record<Cause, string> = {
    POWER: listed
      ? 'Power-loss reports share a transformer. Telstra also lists a network outage here, but these meters sent a power-loss signal, so it is the power.'
      : 'Power-loss reports share a transformer.',
    NETWORK: listed
      ? 'Telstra lists an outage over these meters.'
      : 'Meters lost signal across several transformers with no power-loss signal.',
    METER_FAULT:
      i.meterCount === 1
        ? 'One meter went quiet on its own, with no power-loss signal.'
        : 'Several meters went quiet on their own.',
    TAMPER: 'One meter went quiet and the evidence points at tampering.',
  };
  const held =
    i.action === 'HOLD_AND_RECHECK'
      ? ' The engine is holding it for 15 minutes, because lone meters often come back.'
      : '';
  return `${what[i.cause]}${held} Not confirmed in the field.`;
}

function powerLine(i: Incident, ev: Evidence): [string, string] {
  const gasp = Number(ev.get('Reason codes')?.match(/(\d+)% detached/)?.[1] ?? 0);
  const secs = Number(ev.get('Timing')?.match(/\((\d+) s apart\)/)?.[1] ?? Number.NaN);
  const n = i.meterCount;
  const within = Number.isFinite(secs)
    ? ` All dropped within ${secs < 60 ? `${secs} s` : `${Math.round(secs / 60)} min`}.`
    : '';
  const text =
    gasp === 0
      ? n === 1
        ? 'No power-loss signal: the meter just lost connection.'
        : `No power-loss signal: all ${n} meters just lost connection.${within}`
      : n === 1
        ? 'The meter sent a power-loss signal (last gasp).'
        : `${Math.round((n * gasp) / 100)} of ${n} meters reported power loss.${within}`;
  return [text, `Telstra Loss of Connectivity · ${clockWithZone(i.openedAt)}`];
}

function networkLine(i: Incident, ev: Evidence): [string, string] {
  const na = ev.get('Outage API');
  const pct = na?.match(/covering (\d+)%/)?.[1];
  const text =
    !na || na.includes('not checked')
      ? 'Not asked yet; excluded from the assessment.'
      : na.startsWith('outage listed')
        ? `Telstra lists an outage${pct ? ` covering ${pct}% of these meters` : ''}.`
        : 'No outage listed for these meters.';
  return [text, `Telstra Network Availability · as of ${clockWithZone(i.updatedAt)}`];
}

function locationLine(i: Incident, ev: Evidence): [string, string] {
  const lv = ev.get('Location Verification');
  if (lv === undefined) {
    return [
      'Not checked: only asked for 3 meters or fewer. Excluded from the assessment.',
      'Telstra Location Verification',
    ];
  }
  if (lv.includes('not checked'))
    return ['No answer yet; excluded from the assessment.', 'Telstra Location Verification'];
  const text = lv.includes('moved') ? `${lv[0].toUpperCase()}${lv.slice(1)}.` : `${lv}.`;
  return [
    text.replace(/^SIM/, 'The SIM'),
    `Telstra Location Verification · as of ${clockWithZone(i.updatedAt)}`,
  ];
}

function assetLine(i: Incident, ev: Evidence): [string, string] {
  const pct = ev.get('Where')?.match(/(\d+)% of the meters/)?.[1];
  const t = i.transformerIds;
  const text =
    t.length === 1
      ? `Affected meters share transformer ${t[0]}${pct ? `; ${pct}% of its meters are silent` : ''}.`
      : `Affected meters are on ${t.length} transformers${pct ? `; ${pct}% of their meters are silent` : ''}.`;
  return [text, 'Meter register'];
}

// ---------- the page ----------

export function ConceptPage(props: Props) {
  const { meters, incidents, isDone, live } = props;
  const [workspace, setWorkspace] = useState<Workspace>('room');
  const [picked, setPicked] = useState<string | undefined>();
  const [opened, setOpened] = useState<string | undefined>();
  const [query, setQuery] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [owners, setOwners] = useState<Record<string, string>>({});

  // Owners come from each incident's history (the last ASSIGN action), fetched once per incident.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const { incidentId } of incidents) {
      if (asked.current.has(incidentId)) continue;
      asked.current.add(incidentId);
      fetchHistory(incidentId).then((h) => {
        const last = h?.actions.filter((a) => a.action === 'ASSIGN').at(-1);
        if (last?.note) setOwners((o) => ({ ...o, [incidentId]: last.note as string }));
      });
    }
  }, [incidents]);

  // 1 / 2 switch workspace (not while typing).
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'SELECT') return;
      if (e.key === '1') setWorkspace('room');
      if (e.key === '2') setWorkspace('desk');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const priorityOf = (i: Incident): Priority =>
    isDone(i.incidentId) ? 'done' : WAITING.includes(i.action) ? 'wait' : 'act';
  const ownerOf = (i: Incident) => owners[i.incidentId] ?? 'Unassigned';
  const order: Record<Priority, number> = { act: 0, wait: 1, done: 2 };
  const q = query.trim().toLowerCase();
  const shown = [...incidents]
    .filter(
      (i) =>
        !q ||
        [i.incidentId, i.suburb, ...i.transformerIds, ...i.meterIds].some((s) =>
          s.toLowerCase().includes(q),
        ),
    )
    .filter((i) =>
      show === 'all'
        ? true
        : show === 'unassigned'
          ? ownerOf(i) === 'Unassigned'
          : priorityOf(i) === show,
    )
    .sort(
      (a, b) =>
        order[priorityOf(a)] - order[priorityOf(b)] ||
        b.meterCount - a.meterCount ||
        b.openedAt.localeCompare(a.openedAt),
    );
  const selected = shown.find((i) => i.incidentId === picked) ?? shown[0];
  const affected = shown.reduce((n, i) => n + i.meterCount, 0);
  const needAction = shown.filter((i) => priorityOf(i) === 'act').length;
  const unassigned = shown.filter((i) => ownerOf(i) === 'Unassigned').length;

  let lastChange = '';
  for (const i of incidents) {
    if (!lastChange || Date.parse(i.updatedAt) > Date.parse(lastChange)) lastChange = i.updatedAt;
  }

  const saveOwner = async (id: string, owner: string): Promise<Saved> => {
    const result = await recordAction(id, 'ASSIGN', owner);
    if (result !== 'failed' && result !== 'key-needed') setOwners((o) => ({ ...o, [id]: owner }));
    return result;
  };

  const openStory = (id: string) => {
    setPicked(id);
    setOpened(id);
    setWorkspace('desk');
  };
  const openedIncident =
    incidents.find((i) => i.incidentId === opened) ??
    props.closed.find((i) => i.incidentId === opened);

  return (
    <div className="cx">
      <header className="cx-top">
        <div className="cx-brand">
          <img src="/brand/telstra-logo.png" alt="Telstra" />
          <b>4 Pillars</b>
        </div>
        <nav className="cx-tabs" aria-label="Workspace">
          {(['room', 'desk'] as Workspace[]).map((w) => (
            <button
              key={w}
              type="button"
              className={workspace === w ? 'is-on' : undefined}
              onClick={() => {
                setWorkspace(w);
                if (w === 'desk') setOpened(undefined);
              }}
            >
              {w === 'room' ? 'Control room' : 'Outage desk'}
            </button>
          ))}
        </nav>
        <a className="cx-toplink" href="?story">
          Story view
        </a>
      </header>

      <section className="cx-head">
        <div>
          <h1>{workspace === 'room' ? 'Control room' : 'Outage desk'}</h1>
          <p>Melbourne north · {count(meters.length)} smart meters</p>
        </div>
        <div className={`cx-prov${live ? '' : ' is-down'}`}>
          <b>
            <i aria-hidden="true" />
            {live ? 'Live data' : 'Not live'}
          </b>
          <span>
            Simulated meters (digital twin)
            {lastChange ? ` · last change ${clockSeconds(lastChange)} AEDT` : ''}
          </span>
        </div>
      </section>

      <section className="cx-filter" aria-label="Filter">
        <input
          className="cx-search"
          type="search"
          placeholder="Find an incident, suburb, transformer or meter"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="cx-show">
          Show
          <select value={show} onChange={(e) => setShow(e.target.value as Show)}>
            <option value="all">All incidents</option>
            <option value="act">Needs action</option>
            <option value="wait">Waiting</option>
            <option value="done">Handled</option>
            <option value="unassigned">Unassigned</option>
          </select>
        </label>
        <p className="cx-sum">
          <b>{shown.length}</b> {shown.length === 1 ? 'incident' : 'incidents'} shown ·{' '}
          <b>{count(affected)}</b> affected meters · <b>{needAction}</b> need action ·{' '}
          <b>{unassigned}</b> unassigned
        </p>
      </section>

      {workspace === 'room' ? (
        <div className="cx-room">
          <aside className="cx-queue" aria-label="Incident queue">
            <h2 className="cx-pane">Incident queue</h2>
            <ol>
              {shown.map((i) => (
                <li key={i.incidentId}>
                  <button
                    type="button"
                    className={`cx-q${i === selected ? ' is-on' : ''}`}
                    aria-label={`${assessment(i, evidenceOf(i))}, ${where(i)}, ${i.meterCount} ${i.meterCount === 1 ? 'meter' : 'meters'}, ${STATUS[priorityOf(i)]}`}
                    aria-current={i === selected ? 'true' : undefined}
                    onClick={() => setPicked(i.incidentId)}
                  >
                    <span className="cx-q__row cx-mono cx-dim">
                      <span>{i.incidentId.toUpperCase()}</span>
                      <span>{clockTime(i.openedAt)}</span>
                    </span>
                    <span className="cx-q__title">{assessment(i, evidenceOf(i))}</span>
                    <span className="cx-dim">{where(i)}</span>
                    <span className="cx-q__row">
                      <span>
                        {count(i.meterCount)} {i.meterCount === 1 ? 'meter' : 'meters'}
                      </span>
                      <Status p={priorityOf(i)} />
                    </span>
                  </button>
                </li>
              ))}
              {shown.length === 0 && <li className="cx-empty">No incidents match.</li>}
            </ol>
          </aside>

          <section className="cx-centre">
            <div className="cx-mapwrap">
              <h2 className="cx-pane">Incident locations</h2>
              <div className="cx-map">
                <MeterMap
                  meters={meters}
                  incidents={shown}
                  selectedId={selected?.incidentId}
                  onSelect={setPicked}
                  colorOf={(i) => MAP_COLOR[priorityOf(i)]}
                  labelOf={(i) => i.transformerIds.join(', ')}
                  quietMeters
                  scale
                />
              </div>
              <p className="cx-caption">
                Each circle covers an incident's silent meters; the label is its transformer.
              </p>
            </div>
            <EventLog
              shown={shown}
              closed={props.closed}
              selectedId={selected?.incidentId}
              onSelect={setPicked}
            />
          </section>

          <aside className="cx-detail" aria-label="Selected incident">
            {selected ? (
              <Detail
                key={selected.incidentId}
                incident={selected}
                priority={priorityOf(selected)}
                owner={ownerOf(selected)}
                doneText={props.doneText(selected)}
                onAct={() => props.onAct(selected.incidentId)}
                onSaveOwner={(o) => saveOwner(selected.incidentId, o)}
                onOpenStory={() => openStory(selected.incidentId)}
              />
            ) : (
              <p className="cx-empty">
                All {count(meters.length)} meters are reporting. Nothing needs attention.
              </p>
            )}
          </aside>
        </div>
      ) : openedIncident ? (
        <div className="cx-storywrap">
          <button type="button" className="cx-back" onClick={() => setOpened(undefined)}>
            ← Back to the outage desk
          </button>
          <div className="st cx-embed">
            <Story
              meters={meters}
              incidents={incidents}
              closed={props.closed}
              live={live}
              isDone={isDone}
              doneText={props.doneText}
              onAct={props.onAct}
              incident={openedIncident}
            />
          </div>
        </div>
      ) : (
        <div className="cx-deskwrap">
          <table className="cx-table">
            <thead>
              <tr>
                <th>Incident</th>
                <th>Assessment</th>
                <th className="cx-num">Sure</th>
                <th className="cx-num">Meters</th>
                <th>Status</th>
                <th>Owner</th>
                <th>
                  <span className="cx-sr">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.incidentId}>
                  <td>
                    <span className="cx-mono">{i.incidentId.toUpperCase()}</span>
                    <small>{where(i)}</small>
                  </td>
                  <td>
                    <span className="cx-assess">
                      <CauseMark cause={i.cause} color="#131a35" />
                      {assessment(i, evidenceOf(i))}
                    </span>
                  </td>
                  <td className="cx-num cx-mono">{Math.round(i.confidence * 100)}%</td>
                  <td className="cx-num cx-mono">{count(i.meterCount)}</td>
                  <td>
                    <Status p={priorityOf(i)} />
                  </td>
                  <td>{ownerOf(i)}</td>
                  <td className="cx-num">
                    <button
                      type="button"
                      className="cx-btn"
                      aria-label={`Open ${i.incidentId.toUpperCase()}`}
                      onClick={() => openStory(i.incidentId)}
                    >
                      Open
                    </button>
                  </td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={7} className="cx-empty">
                    {incidents.length === 0
                      ? `All ${count(meters.length)} meters are reporting. Nothing needs attention.`
                      : 'No incidents match.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Status({ p }: { p: Priority }) {
  return (
    <span className={`cx-status cx-status--${p}`}>
      {p === 'act' && <i aria-hidden="true" />}
      {STATUS[p]}
    </span>
  );
}

// ---------- event log ----------

interface LogRow {
  at: string;
  id: string;
  source: string;
  text: string;
}

function EventLog(props: {
  shown: Incident[];
  closed: ClosedIncident[];
  selectedId?: string;
  onSelect: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const rows: LogRow[] = [];
  for (const i of props.shown) {
    const n = i.meterCount;
    rows.push({
      at: i.openedAt,
      id: i.incidentId,
      source: 'Loss of Connectivity',
      text: `${n} ${n === 1 ? 'meter' : 'meters'} went quiet in ${i.suburb}.`,
    });
    rows.push({
      at: i.updatedAt,
      id: i.incidentId,
      source: 'Engine',
      text: `${assessment(i, evidenceOf(i))}, ${Math.round(i.confidence * 100)}% sure: ${ACTION_TEXT[i.action].button.toLowerCase()}.`,
    });
  }
  for (const c of props.closed) {
    rows.push({
      at: c.closedAt,
      id: c.incidentId,
      source: 'Engine',
      text: `Closed: ${c.closeReason ?? 'meters back online'}.`,
    });
  }
  rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const visible = all ? rows.slice(0, 60) : rows.slice(0, 6);
  const canSelect = new Set(props.shown.map((i) => i.incidentId));

  return (
    <div className="cx-log">
      <h2 className="cx-pane">
        Event log
        <span className="cx-dim">
          {visible.length} of {rows.length}
        </span>
      </h2>
      <div className="cx-log__scroll">
        <table className="cx-table cx-table--log">
          <thead>
            <tr>
              <th>Time (AEDT)</th>
              <th>Incident</th>
              <th>Event</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr
                key={`${r.id}-${r.at}-${r.source}`}
                className={r.id === props.selectedId ? 'is-on' : undefined}
              >
                <td className="cx-mono">{clockSeconds(r.at)}</td>
                <td>
                  {canSelect.has(r.id) ? (
                    <button type="button" className="cx-link" onClick={() => props.onSelect(r.id)}>
                      {r.id.toUpperCase()}
                    </button>
                  ) : (
                    <span className="cx-mono cx-dim">{r.id.toUpperCase()}</span>
                  )}
                </td>
                <td>
                  <span className="cx-dim">{r.source} · </span>
                  {r.text}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={3} className="cx-empty">
                  No events in the last hour.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {rows.length > 6 && (
        <button type="button" className="cx-link cx-more" onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer events' : `Show ${Math.min(rows.length, 60) - 6} more events`}
        </button>
      )}
    </div>
  );
}

// ---------- detail ----------

function Detail(props: {
  incident: Incident;
  priority: Priority;
  owner: string;
  doneText: string;
  onAct: () => void;
  onSaveOwner: (owner: string) => Promise<Saved>;
  onOpenStory: () => void;
}) {
  const { incident: i, priority } = props;
  const ev = evidenceOf(i);
  const [draft, setDraft] = useState(props.owner);
  const [saved, setSaved] = useState<Saved | null>(null);
  useEffect(() => setDraft(props.owner), [props.owner]);

  const lines: [string, [string, string]][] = [
    ['Power', powerLine(i, ev)],
    ['Network', networkLine(i, ev)],
    ['Location', locationLine(i, ev)],
    ['Asset context', assetLine(i, ev)],
  ];
  const probs = (Object.entries(i.probabilities) as [Cause, number][]).sort((a, b) => b[1] - a[1]);
  const reason = ev.get('Verdict')?.match(/\(([^;)]*(?:\([^)]*\))?[^;)]*)/)?.[1];
  const choice = chooseAction(i.probabilities, i.meterCount);
  const held = i.action === 'HOLD_AND_RECHECK';
  const review = i.confidence < 0.6;
  const savedText: Record<Saved, string> = {
    saved: 'Saved with the incident.',
    local: 'Shown here only (no backend in this mode).',
    'key-needed': 'Not saved: the demo key is needed.',
    failed: 'Not saved: the server could not be reached.',
  };

  return (
    <div className="cx-d">
      <p className="cx-mono cx-dim cx-d__crumb">
        {i.incidentId.toUpperCase()} / {i.transformerIds.join(', ')}
      </p>
      <h2 className="cx-d__title">{assessment(i, ev)}</h2>
      <p className="cx-dim">
        {i.suburb} · {count(i.meterCount)} affected {i.meterCount === 1 ? 'meter' : 'meters'}
      </p>
      <p className="cx-d__statement">{statement(i, ev)}</p>

      <dl className="cx-ev">
        {lines.map(([label, [text, source]]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {text}
              <small>{source}</small>
            </dd>
          </div>
        ))}
      </dl>

      <section className="cx-block">
        <h3>Assessment</h3>
        <ul className="cx-bars">
          {probs.map(([c, p]) => (
            <li key={c} className={c === i.cause ? 'is-top' : undefined}>
              <span>{CAUSE_STYLE[c].label}</span>
              <span className="cx-bar">
                <i style={{ width: `${Math.max(1, p * 100)}%` }} />
              </span>
              <span className="cx-mono">{Math.round(p * 100)}%</span>
            </li>
          ))}
        </ul>
        {reason && <p className="cx-dim cx-small">Main reason: {reason}.</p>}
        <small className="cx-src">4 Pillars engine · {clockWithZone(i.updatedAt)}</small>
      </section>

      <section className="cx-block">
        <h3>Recommendation</h3>
        <p className="cx-d__rec">{actionSentence(i)}</p>
        <p className="cx-dim cx-small">
          {review
            ? `Only ${Math.round(i.confidence * 100)}% sure, below the 60% needed to act alone.`
            : held
              ? `Holding. Rechecks at ${clockWithZone(recheckAt(i))}.`
              : `Expected extra cost ${dollars(choice.cost)}. The next best option (${humanise(choice.runnerUp)}) would cost about ${dollars(choice.runnerUpCost)}.`}
        </p>
        <div className="cx-actions">
          <button
            type="button"
            className="cx-btn cx-btn--primary"
            onClick={props.onAct}
            disabled={priority === 'done'}
          >
            {priority === 'done' ? props.doneText : ACTION_TEXT[i.action].button}
          </button>
          <button type="button" className="cx-btn" onClick={props.onOpenStory}>
            How it decided
          </button>
        </div>
      </section>

      <section className="cx-block">
        <h3>Response owner</h3>
        <div className="cx-actions">
          <select
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setSaved(null);
            }}
            aria-label="Response owner"
          >
            {OWNERS.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
          <button
            type="button"
            className="cx-btn"
            disabled={draft === props.owner}
            onClick={async () => setSaved(await props.onSaveOwner(draft))}
          >
            Save owner
          </button>
        </div>
        <p className="cx-dim cx-small">
          {saved ? savedText[saved] : 'Saved with the incident, so it shows in its history.'}
        </p>
      </section>
    </div>
  );
}
