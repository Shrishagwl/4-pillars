/**
 * Main screens: control room + outage desk (the older dashboard is at ?classic).
 *
 * Calm and editorial: warm white page, a sand filter band, hairlines between panes, navy text,
 * blue only for the active tab, selection and the one action. Every statement says where it came
 * from and when ("Telstra Network Availability · as of 05:39 AEDT"), the assessment is worded as
 * operators would ("Suspected power fault", "Isolated meter offline", "Cause undetermined"), and
 * nothing claims more than the system knows ("Not confirmed in the field").
 *
 *   Control room  map + event log | evidence by question, recommendation, owner
 *   Outage desk   one table; Open shows the incident's story (answer first, four pillars)
 *
 * Ownership is real: saved through ingest-api's actions (#103) as ASSIGN with the owner as the
 * note, so it survives a refresh and shows in the incident's history.
 */
import { useEffect, useRef, useState } from 'react';
import { CauseMark } from '../components/CauseMark.tsx';
import { MeterMap } from '../components/MeterMap.tsx';
import { fetchHistory, recordAction, type Saved } from '../data/actions.ts';
import { EvaluationPage } from '../pages/EvaluationPage.tsx';
import { ScenariosPage } from '../pages/ScenariosPage.tsx';
import type { Action, Cause, ClosedIncident, Incident, Meter } from '../types.ts';
import {
  ACTION_TEXT,
  actionSentence,
  CAUSE_STYLE,
  humanise,
  recheckAt,
  TELSTRA_CAUSE_COLOR,
  TELSTRA_NORMAL_COLOR,
} from '../utils/causes.ts';
import { chooseAction, savedDollars } from '../utils/costs.ts';
import { clockSeconds, clockWithZone, count, dollars, splitEvidence } from '../utils/format.ts';
import { DemoMenu } from './DemoMenu.tsx';
import { ProofNote } from './ProofNote.tsx';
import { Story } from './StoryPage.tsx';
import './concept.css';

type Priority = 'act' | 'wait' | 'done';
type Workspace = 'room' | 'desk' | 'scenarios' | 'evaluation';
const WORKSPACES: Workspace[] = ['room', 'desk', 'scenarios', 'evaluation'];
/** Only the operator's two workspaces are tabs; the proof and the demo are reached from where they're needed. */
const TABS: Workspace[] = ['room', 'desk'];
const TAB_NAME: Record<Workspace, string> = {
  room: 'Control room',
  desk: 'Outage desk',
  scenarios: 'Scenarios',
  evaluation: 'Evaluation',
};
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
  // A high engine score is still not field confirmation, so these stay hedged.
  switch (i.cause) {
    case 'POWER':
      return 'Suspected power fault';
    case 'NETWORK':
      return (ev.get('Outage API') ?? '').startsWith('outage listed')
        ? 'Reported network outage'
        : 'Suspected network outage';
    case 'METER_FAULT':
      return i.meterCount === 1 ? 'Isolated meter offline' : 'Suspected meter faults';
    default:
      return 'Suspected tampering';
  }
}

function assets(i: Incident): string {
  const t = i.transformerIds;
  return t.length <= 2 ? t.join(', ') : `${t[0]} and ${t.length - 1} more`;
}

function where(i: Incident): string {
  return `${i.suburb} · ${assets(i)}`;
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
  const [workspace, setWorkspace] = useState<Workspace>(() => {
    const w = new URLSearchParams(window.location.search).get('workspace') as Workspace | null;
    return w && WORKSPACES.includes(w) ? w : 'room';
  });
  // Keep the address in step with the tab, so refresh and Back land on the same workspace.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (workspace !== 'room') params.set('workspace', workspace);
    else params.delete('workspace');
    params.delete('concept'); // old links; the main screens no longer need it
    const query = params.toString().replace(/=(&|$)/g, '$1');
    const next = query ? `?${query}` : '';
    if (next !== window.location.search) {
      window.history.replaceState(null, '', `${window.location.pathname}${next}`);
    }
  }, [workspace]);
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
      const w = TABS[Number(e.key) - 1];
      if (w) setWorkspace(w);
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
  // Expected saving against today's rule, from the engine's own cost model for the shown incidents.
  const saving = shown.reduce((n, i) => n + savedDollars(i), 0);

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
        <a className="cx-brand" href="/" aria-label="4 Pillars home">
          <img src="/brand/telstra-logo.png" alt="" />
          <b>4 Pillars</b>
        </a>
        <nav className="cx-tabs" aria-label="Workspace">
          {TABS.map((w) => (
            <button
              key={w}
              type="button"
              className={workspace === w ? 'is-on' : undefined}
              onClick={() => {
                setWorkspace(w);
                if (w === 'desk') setOpened(undefined);
              }}
            >
              {TAB_NAME[w]}
            </button>
          ))}
        </nav>
        <DemoMenu onOpenScenarios={() => setWorkspace('scenarios')} />
      </header>

      {/* An open report takes the whole screen: the desk heading and filters step aside. */}
      {(workspace === 'room' || (workspace === 'desk' && !openedIncident)) && (
        <>
          <section className="cx-head">
            <div>
              <h1>{TAB_NAME[workspace]}</h1>
              <p>
                Why did the meters go silent: power, network, a faulty meter or tampering? Demo
                area: Melbourne north · {count(meters.length)} smart meters
              </p>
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
              aria-label="Search incidents"
              placeholder="Incident, transformer, meter or suburb"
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
              {saving > 0 && (
                <>
                  {' '}
                  · <b>{dollars(saving)}</b> expected saving vs the 15-minute rule{' '}
                  <ProofNote onOpenEvaluation={() => setWorkspace('evaluation')} />
                </>
              )}
            </p>
          </section>
        </>
      )}

      {/* The proof and the demo controls, as full pages inside the same frame. */}
      {workspace === 'scenarios' ? (
        <div className="cx-page">
          <BackLink onBack={() => setWorkspace('room')} />
          <ScenariosPage incidents={incidents} onOpenIncident={openStory} />
        </div>
      ) : workspace === 'evaluation' ? (
        <div className="cx-page">
          <BackLink onBack={() => setWorkspace('room')} />
          <EvaluationPage />
        </div>
      ) : workspace === 'room' ? (
        <div className="cx-room">
          <section className="cx-centre">
            <div className="cx-mapwrap">
              <h2 className="cx-pane">
                Incident locations{' '}
                <span className="cx-dim">Circles cover each incident's silent meters</span>
              </h2>
              <div className="cx-map">
                <MeterMap
                  meters={meters}
                  incidents={shown}
                  selectedId={selected?.incidentId}
                  onSelect={setPicked}
                  colorOf={(i) => TELSTRA_CAUSE_COLOR[i.cause]}
                  quietMeters
                  scale
                  fitIncidents
                  normalColor={TELSTRA_NORMAL_COLOR}
                />
              </div>
              <ul className="cx-legend" aria-label="Map key">
                {(['POWER', 'NETWORK', 'METER_FAULT', 'TAMPER'] as Cause[]).map((c) => (
                  <li key={c}>
                    <CauseMark cause={c} color={TELSTRA_CAUSE_COLOR[c]} /> {CAUSE_STYLE[c].label}
                  </li>
                ))}
                <li>
                  <i
                    className="cx-legend__dot"
                    style={{ background: TELSTRA_NORMAL_COLOR, opacity: 0.35 }}
                  />{' '}
                  Reporting normally
                </li>
              </ul>
            </div>
            <EventLog
              shown={shown}
              closed={props.closed}
              selectedId={selected?.incidentId}
              onSelect={setPicked}
              onOpenReport={openStory}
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
                {incidents.length === 0
                  ? 'No open incidents in this feed.'
                  : 'No incidents match this filter.'}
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
          <table className="cx-table cx-table--desk">
            <thead>
              <tr>
                <th>Incident</th>
                <th>Assessment</th>
                <th className="cx-num">Engine score</th>
                <th className="cx-num">Meters</th>
                <th>Owner</th>
                <th>
                  <span className="cx-sr">Open report</span>
                </th>
              </tr>
            </thead>
            {(['act', 'wait', 'done'] as Priority[]).map((p) => {
              const group = shown.filter((i) => priorityOf(i) === p);
              if (group.length === 0) return null;
              return (
                <tbody key={p}>
                  <tr className="cx-group">
                    <th colSpan={6} scope="colgroup">
                      <Status p={p} /> <span className="cx-dim">{group.length}</span>
                    </th>
                  </tr>
                  {group.map((i) => (
                    <tr
                      key={i.incidentId}
                      className="cx-row"
                      onClick={() => openStory(i.incidentId)}
                    >
                      <td>
                        <button
                          type="button"
                          className="cx-rowlink cx-mono"
                          aria-label={`Open the report for ${i.incidentId.toUpperCase()}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            openStory(i.incidentId);
                          }}
                        >
                          {i.incidentId.toUpperCase()}
                        </button>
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
                      <td className={ownerOf(i) === 'Unassigned' ? 'cx-dim' : undefined}>
                        {ownerOf(i)}
                      </td>
                      <td className="cx-num">
                        <svg className="cx-chev cx-row__chev" viewBox="0 0 7 12" aria-hidden="true">
                          <path d="M1 1l5 5-5 5" />
                        </svg>
                      </td>
                    </tr>
                  ))}
                </tbody>
              );
            })}
            {shown.length === 0 && (
              <tbody>
                <tr>
                  <td colSpan={6} className="cx-empty">
                    {incidents.length === 0
                      ? 'No open incidents in this feed.'
                      : 'No incidents match this filter.'}
                  </td>
                </tr>
              </tbody>
            )}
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
  onOpenReport: (id: string) => void;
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
      text: `${assessment(i, evidenceOf(i))}, engine score ${Math.round(i.confidence * 100)}%: ${ACTION_TEXT[i.action].button.toLowerCase()}.`,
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
                    <button
                      type="button"
                      className="cx-link"
                      title="Open this closed incident's report"
                      onClick={() => props.onOpenReport(r.id)}
                    >
                      {r.id.toUpperCase()}
                    </button>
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
            ? `Engine score ${Math.round(i.confidence * 100)}%, below the 60% needed to act alone.`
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
            {priority !== 'done' && (
              <svg className="cx-chev" viewBox="0 0 7 12" aria-hidden="true">
                <path d="M1 1l5 5-5 5" />
              </svg>
            )}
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

/** Back to the operator's screens from the full Scenarios or Evaluation page. */
function BackLink({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="cx-back" onClick={onBack}>
      <svg className="cx-chev cx-chev--back" viewBox="0 0 7 12" aria-hidden="true">
        <path d="M6 1 1 6l5 5" />
      </svg>
      Control room
    </button>
  );
}
