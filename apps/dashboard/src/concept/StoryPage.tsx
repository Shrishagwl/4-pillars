/**
 * Incident report: opened from the dashboard (one click deep), it explains a single incident in
 * the team's own four pillars. Answer first, then Signal -> Insight -> Decision -> Action, then
 * today's rule against 4 Pillars. It has no queue or navigation of its own. Every number comes from the live system: the incident, the engine's stored history
 * and each meter's Loss of Connectivity reports (GET /meters/events).
 */
import { useEffect, useState } from 'react';
import { CauseMark } from '../components/CauseMark.tsx';
import { MeterMap } from '../components/MeterMap.tsx';
import { fetchHistory, type History } from '../data/actions.ts';
import { SOURCE } from '../data/source.ts';
import type { Action, Cause, ClosedIncident, Incident, Meter } from '../types.ts';
import {
  ACTION_TEXT,
  actionSentence,
  CAUSE_STYLE,
  TELSTRA_CAUSE_COLOR,
  TELSTRA_NORMAL_COLOR,
} from '../utils/causes.ts';
import { savedDollars } from '../utils/costs.ts';
import { clockTime, confidence, dollars, duration, splitEvidence } from '../utils/format.ts';
import './story.css';

const INGEST_URL = (import.meta.env.VITE_INGEST_URL ?? 'http://localhost:8081').replace(/\/$/, '');

interface DropEvent {
  meterId: string;
  reasonGroup: string;
  eventTime: string;
}

export interface StoryProps {
  meters: Meter[];
  incidents: Incident[];
  /** Closed in the last hour, newest first: what to show when nothing is open. */
  closed: ClosedIncident[];
  live: boolean;
  isDone: (id: string) => boolean;
  doneText: (incident: Incident) => string;
  onAct: (id: string) => void;
}

const VERDICT: Record<Cause, string> = {
  POWER: "It's a power cut",
  NETWORK: "It's Telstra's network, not the power",
  METER_FAULT: 'It looks like a faulty meter',
  TAMPER: 'Someone may have tampered with it',
};

const VERDICT_PAST: Record<Cause, string> = {
  POWER: 'It was a power cut',
  NETWORK: "It was Telstra's network, not the power",
  METER_FAULT: 'It looked like a faulty meter',
  TAMPER: 'Someone may have tampered with it',
};

const ACTION_SHORT: Record<Action, string> = {
  DISPATCH_POWER_CREW: 'Send a power crew',
  WAIT_FOR_NETWORK: "Don't send anyone",
  DISPATCH_METER_TECH: 'Send a meter technician',
  INVESTIGATE_TAMPER: 'Call revenue protection',
  HOLD_AND_RECHECK: 'Wait 15 minutes, then check again',
  MANUAL_REVIEW: 'An operator decides',
};

const TODAY_NOTE: Record<Cause, string> = {
  POWER: "A meter technician can't fix a power cut.",
  NETWORK: 'The meters are fine, so every trip is wasted.',
  METER_FAULT: 'The right job, at the same time.',
  TAMPER: 'The meter gets replaced; nobody asks who took it.',
};

export function Story(props: StoryProps & { incident: Incident }) {
  const { incident, meters } = props;
  const [history, setHistory] = useState<History | null>(null);
  const [events, setEvents] = useState<DropEvent[] | null>(null);

  useEffect(() => {
    let stopped = false;
    fetchHistory(incident.incidentId).then((h) => !stopped && setHistory(h));
    if (SOURCE === 'api') {
      const since = new Date(Date.parse(incident.openedAt) - 60_000).toISOString();
      const ids = incident.meterIds.slice(0, 500).join(',');
      fetch(`${INGEST_URL}/meters/events?ids=${ids}&since=${encodeURIComponent(since)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((body: { events: DropEvent[] } | null) => !stopped && setEvents(body?.events ?? null))
        .catch(() => !stopped && setEvents(null));
    }
    return () => {
      stopped = true;
    };
  }, [incident.incidentId, incident.openedAt, incident.meterIds]);

  const ev = new Map(incident.evidence.map(splitEvidence).map((e) => [e.label, e.detail]));
  const review = incident.confidence < 0.6;
  const score = confidence(incident.confidence);
  const done = props.isDone(incident.incidentId);
  const closed = 'closedAt' in incident ? (incident as ClosedIncident) : null;
  const n = incident.meterCount;
  const meterWord = n === 1 ? 'meter' : 'meters';

  // Signal: the drop-off, from each meter's own reports when we have them.
  const firstPerMeter = new Map<string, DropEvent>();
  for (const e of events ?? []) if (!firstPerMeter.has(e.meterId)) firstPerMeter.set(e.meterId, e);
  const drops = [...firstPerMeter.values()];
  const t0 = drops.length ? Date.parse(drops[0].eventTime) : 0;
  const t1 = drops.length ? Date.parse(drops[drops.length - 1].eventTime) : 0;
  const lastGasps = drops.filter((d) => d.reasonGroup === 'DETACHED').length;
  const inFirst30s = drops.filter((d) => Date.parse(d.eventTime) - t0 <= 30_000).length;
  const spreadSeconds = drops.length
    ? (t1 - t0) / 1000
    : Number(ev.get('Timing')?.match(/\((\d+) s apart\)/)?.[1] ?? 0);

  // Decision: did the answer change as reports arrived?
  const verdicts = history?.verdicts ?? [];
  const first = verdicts[0];
  const changed = first && first.cause !== incident.cause;
  const settled = verdicts.find((v) => v.cause === incident.cause);
  const switchedIn =
    first && settled ? duration(Date.parse(settled.at) - Date.parse(first.at)) : null;
  const firstSaw = first?.meterCount ?? 1;
  const rawReason = ev.get('Verdict')?.match(/\(([^;)]*(?:\([^)]*\))?[^;)]*)/)?.[1];
  // Close a bracket the match cut off, e.g. "no last gasp (the power-loss signal".
  const reason =
    rawReason && rawReason.split('(').length > rawReason.split(')').length
      ? `${rawReason})`
      : rawReason;

  const saved = savedDollars(incident);
  const answeredIn = incident.firstVerdictAt
    ? duration(Date.parse(incident.firstVerdictAt) - Date.parse(incident.openedAt))
    : null;
  const jobs = incident.transformerIds.length;
  const firstTruck = clockTime(new Date(Date.parse(incident.openedAt) + 15 * 60_000).toISOString());

  return (
    <>
      <section className="st-hero">
        <div className="st-hero__text">
          <p className="st-eyebrow">
            {closed ? 'Closed incident · ' : ''}
            <span className="st-mono">{incident.incidentId.toUpperCase()}</span> · {incident.suburb}{' '}
            · first report {clockTime(incident.openedAt)}
          </p>
          <h1>
            {n} {meterWord} in {incident.suburb} went silent.{' '}
            <em>
              {review
                ? closed
                  ? "The engine wasn't sure"
                  : "The engine isn't sure yet"
                : (closed ? VERDICT_PAST : VERDICT)[incident.cause]}
              .
            </em>
          </h1>
          <p className="st-sub">
            {closed ? 'Recommended: ' : ''}
            {actionSentence(incident)} <span>· engine score {score}</span>
          </p>
          {closed ? (
            <p className="st-closed">
              Closed {clockTime(closed.closedAt)}: {closed.closeReason ?? 'meters back online'}.
            </p>
          ) : (
            <div className="st-actions">
              <button
                type="button"
                className="st-btn"
                disabled={done}
                onClick={() => props.onAct(incident.incidentId)}
              >
                {done ? props.doneText(incident) : ACTION_TEXT[incident.action].button}
              </button>
            </div>
          )}
        </div>
        <div className="st-map-block">
          <p className="st-map-label">Demo area: Melbourne north</p>
          <div className="st-hero__map">
            <MeterMap
              meters={meters}
              incidents={closed ? [...props.incidents, closed] : props.incidents}
              selectedId={incident.incidentId}
              focusId={incident.incidentId}
              colorOf={(i) => TELSTRA_CAUSE_COLOR[i.cause]}
              normalColor={TELSTRA_NORMAL_COLOR}
            />
          </div>
        </div>
      </section>

      <div className="st-band">
        <section className="st-pillars" aria-label="How 4 Pillars decided">
          <article className="st-pillar">
            <p className="st-step">
              <b>1</b> Signal
            </p>
            <p className="st-source">Telstra Loss of Connectivity</p>
            <h2>
              {n === 1
                ? '1 SIM dropped'
                : drops.length
                  ? `${n} SIMs dropped, ${inFirst30s} in the first 30 s`
                  : `${n} SIMs dropped within ${spreadSeconds < 60 ? `${Math.round(spreadSeconds)} s` : `${Math.round(spreadSeconds / 60)} min`}`}
            </h2>
            <p>
              {drops.length
                ? lastGasps === 0
                  ? drops.length === 1
                    ? 'No last gasp, so it looks like lost signal, not lost power. Not confirmed in the field.'
                    : 'None sent a last gasp, so it looks like lost signal, not lost power. Not confirmed in the field.'
                  : lastGasps === drops.length
                    ? 'Every one sent a last gasp: the power went off.'
                    : `${Math.round((lastGasps / drops.length) * 100)}% sent a last gasp (power lost); the rest just lost signal.`
                : (ev.get('Reason codes') ?? '')
                    .replace('detached (includes last gasp)', 'sent a last gasp')
                    .replace('detection timeout', 'lost signal')}
            </p>
            {drops.length > 0 && <Signature drops={drops} meters={meters} />}
          </article>

          <article className="st-pillar">
            <p className="st-step">
              <b>2</b> Insight
            </p>
            <p className="st-source">Telstra Network Availability · Location Verification · grid</p>
            <h2>{insightHeadline(ev.get('Outage API'), incident.cause)}</h2>
            <ul>
              {incident.cause === 'POWER' &&
                (ev.get('Outage API') ?? '').startsWith('outage listed') && (
                  <li>
                    But these meters sent a power-loss signal, so it's the power, not the network
                  </li>
                )}
              <li>{locationLine(ev.get('Location Verification'), n)}</li>
              {gridLine(ev.get('Where'), incident.transformerIds) && (
                <li>{gridLine(ev.get('Where'), incident.transformerIds)}</li>
              )}
            </ul>
          </article>

          <article className="st-pillar">
            <p className="st-step">
              <b>3</b> Decision
            </p>
            <p className="st-source">4 Pillars engine</p>
            <h2>
              <CauseMark cause={incident.cause} color="#131a35" />{' '}
              {CAUSE_STYLE[incident.cause].label}, engine score {score}
            </h2>
            <p>
              {changed
                ? `First read, on ${firstSaw} ${firstSaw === 1 ? 'meter' : 'meters'}: ${CAUSE_STYLE[first.cause as Cause]?.label.toLowerCase() ?? first.cause}. Switched ${switchedIn ? `within ${switchedIn}` : 'soon after'} as more reports arrived.`
                : first
                  ? `Same answer since ${clockTime(first.at)}, as reports kept arriving.`
                  : ''}
            </p>
            {reason && <p className="st-reason">Main reason: {reason}.</p>}
          </article>

          <article className="st-pillar st-pillar--action">
            <p className="st-step">
              <b>4</b> Action
            </p>
            <p className="st-source">
              {closed ? 'What the operator was told' : 'For the operator'}
            </p>
            <h2>{ACTION_SHORT[incident.action]}</h2>
            <p>
              {saved > 0
                ? `Expected saving ${dollars(saved)} against today's 15-minute rule.`
                : 'Costs the same as today; the difference is knowing why.'}
            </p>
          </article>
        </section>

        <section className="st-compare" aria-label="Today's rule against 4 Pillars">
          <div>
            <h3>Today's 15-minute rule</h3>
            <p>
              Waits 15 minutes, then sends a technician to each silent transformer: {jobs}{' '}
              {jobs === 1 ? 'job' : 'jobs'}, first at {firstTruck}. {TODAY_NOTE[incident.cause]}
            </p>
          </div>
          <div>
            <h3>With 4 Pillars</h3>
            <p>
              {answeredIn ? `Answered ${answeredIn} after Telstra's first report: ` : ''}
              {ACTION_SHORT[incident.action].toLowerCase()}.{' '}
              {saved > 0 ? `Expected saving ${dollars(saved)}.` : ''}
            </p>
          </div>
        </section>
      </div>
    </>
  );
}

/** Each meter's first drop as a tick: filled = last gasp (power lost), hollow = signal lost. */
function Signature({ drops, meters }: { drops: DropEvent[]; meters: Meter[] }) {
  const transformerOf = new Map(meters.map((m) => [m.meterId, m.transformerId]));
  const lanes = [...new Set(drops.map((d) => transformerOf.get(d.meterId) ?? '?'))].slice(0, 6);
  const t0 = Date.parse(drops[0].eventTime);
  const span = Math.max(10_000, Date.parse(drops[drops.length - 1].eventTime) - t0);
  const W = 300;
  const laneH = 12;
  const H = lanes.length * laneH + 4;
  return (
    <figure className="st-sig">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="When each meter dropped"
      >
        {lanes.map((lane, li) => (
          <line
            key={lane}
            x1="0"
            x2={W}
            y1={li * laneH + 8}
            y2={li * laneH + 8}
            className="st-sig__lane"
          />
        ))}
        {drops.map((d) => {
          const li = lanes.indexOf(transformerOf.get(d.meterId) ?? '?');
          if (li < 0) return null;
          const x = ((Date.parse(d.eventTime) - t0) / span) * (W - 4) + 2;
          const gasp = d.reasonGroup === 'DETACHED';
          return (
            <rect
              key={`${d.meterId}-${d.eventTime}`}
              x={x - 1}
              y={li * laneH + 3}
              width="2"
              height="10"
              className={gasp ? 'st-sig__gasp' : 'st-sig__lost'}
            />
          );
        })}
      </svg>
      <figcaption>
        <span>{clockTime(drops[0].eventTime)}</span>
        <span>
          <i className="st-sig__key st-sig__key--gasp" /> last gasp <i className="st-sig__key" />{' '}
          lost signal
        </span>
        <span>
          +{span < 60_000 ? `${Math.round(span / 1000)} s` : `${Math.round(span / 60_000)} min`}
        </span>
      </figcaption>
    </figure>
  );
}

function insightHeadline(outage: string | undefined, cause: Cause): string {
  if (!outage || outage.includes('not checked')) return 'Telstra not asked yet';
  if (outage.startsWith('outage listed')) return 'Telstra lists an outage here';
  // The engine saw a network outage in the pattern before Telstra's outage list caught up.
  if (cause === 'NETWORK') return "Telstra hasn't listed an outage yet";
  return 'No Telstra outage listed here';
}

function locationLine(lv: string | undefined, meters: number): string {
  if (lv === undefined) return `Location check not needed for ${meters} meters`;
  if (lv.includes('not checked')) return 'Location check: no answer yet';
  if (lv.includes('moved')) return `Location: ${lv}`;
  return "Location: the SIM is still at the meter's address";
}

function gridLine(where: string | undefined, transformers: string[]): string | null {
  const pct = where?.match(/(\d+)% of the meters/)?.[1];
  if (!pct) return null;
  const which =
    transformers.length === 1
      ? `transformer ${transformers[0]}'s`
      : `those ${transformers.length} transformers'`;
  return `Grid: ${pct}% of ${which} meters are silent`;
}
