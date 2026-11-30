import { type KeyboardEvent, useState } from 'react';
import { CauseMark } from '../components/CauseMark.tsx';
import { CausePill } from '../components/CausePill.tsx';
import { EvidenceTimeline } from '../components/EvidenceTimeline.tsx';
import { Icon } from '../components/Icon.tsx';
import { IncidentTimeline } from '../components/IncidentTimeline.tsx';
import { MeterMap } from '../components/MeterMap.tsx';
import { ProbabilityBars } from '../components/ProbabilityBars.tsx';
import { RecentlyClosed } from '../components/RecentlyClosed.tsx';
import type { Action, Cause, ClosedIncident, Incident, Meter } from '../types.ts';
import {
  ACTION_TEXT,
  actionSentence,
  CAUSE_STYLE,
  humanise,
  needsReview,
  REVIEW_STYLE,
  recheckAt,
} from '../utils/causes.ts';
import { chooseAction, savedDollars } from '../utils/costs.ts';
import { clockWithZone, count, dollars, percent, timeAgo } from '../utils/format.ts';

interface Props {
  meters: Meter[];
  incidents: Incident[];
  closed: ClosedIncident[];
  selected: Incident | undefined;
  now: number;
  isDone: (incidentId: string) => boolean;
  doneText: (incident: Incident) => string;
  onSelect: (incidentId: string) => void;
  onAct: (incidentId: string) => void;
  onOverride: (incidentId: string, action: Action) => void;
  onShowOnMap: (incidentId: string) => void;
}

type Filter = 'ALL' | Cause;

const OVERRIDE_CHOICES: Action[] = [
  'DISPATCH_POWER_CREW',
  'DISPATCH_METER_TECH',
  'INVESTIGATE_TAMPER',
  'WAIT_FOR_NETWORK',
];

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'POWER', label: 'Power' },
  { id: 'NETWORK', label: 'Network' },
  { id: 'METER_FAULT', label: 'Meter fault' },
  { id: 'TAMPER', label: 'Tamper' },
];

/** Screen 02 in Figma: the incident queue on the left, everything about one incident on the right. */
export function IncidentPage(props: Props) {
  const { incidents, selected, now } = props;
  const [filter, setFilter] = useState<Filter>('ALL');
  const shown = filter === 'ALL' ? incidents : incidents.filter((i) => i.cause === filter);

  // Up and down arrows move through the queue (and j / k, like a mail client).
  const onQueueKey = (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[event.key];
    if (!step || shown.length === 0) return;
    event.preventDefault();
    const at = shown.findIndex((i) => i.incidentId === selected?.incidentId);
    const next = shown[Math.min(shown.length - 1, Math.max(0, at + step))];
    props.onSelect(next.incidentId);
    document.getElementById(`queue-${next.incidentId}`)?.focus();
  };

  return (
    <main className="incident-page">
      <aside className="queue" aria-label="Incident queue" onKeyDown={onQueueKey}>
        <div className="queue__head">
          <h1 className="queue__title">
            Incidents <span className="badge">{incidents.length} open</span>
          </h1>
          <fieldset className="chips" aria-label="Filter by cause">
            {FILTERS.map((f) => {
              const n =
                f.id === 'ALL'
                  ? incidents.length
                  : incidents.filter((i) => i.cause === f.id).length;
              if (f.id !== 'ALL' && n === 0 && f.id !== filter) return null;
              return (
                <button
                  key={f.id}
                  type="button"
                  className={`chip${f.id === filter ? ' chip--active' : ''}`}
                  onClick={() => setFilter(f.id)}
                  aria-pressed={f.id === filter}
                >
                  {f.id !== 'ALL' && <CauseMark cause={f.id} size={9} />}
                  {f.label}
                  <span className="chip__count">{n}</span>
                </button>
              );
            })}
          </fieldset>
        </div>
        <ul>
          {shown.map((incident) => (
            <li key={incident.incidentId}>
              <QueueRow
                incident={incident}
                now={now}
                active={incident.incidentId === selected?.incidentId}
                onClick={() => props.onSelect(incident.incidentId)}
              />
            </li>
          ))}
        </ul>
        {shown.length === 0 && <p className="muted small queue__empty">No incidents match.</p>}
        <div className="queue__closed">
          <RecentlyClosed closed={props.closed} />
        </div>
      </aside>

      {selected ? (
        <IncidentDetail {...props} incident={selected} />
      ) : (
        <section className="detail detail--empty muted">Pick an incident on the left.</section>
      )}
    </main>
  );
}

function QueueRow(props: {
  incident: Incident;
  now: number;
  active: boolean;
  onClick: () => void;
}) {
  const { incident, now, active } = props;
  const review = needsReview(incident);
  return (
    <button
      id={`queue-${incident.incidentId}`}
      type="button"
      className={`queue-row${active ? ' queue-row--active' : ''}`}
      onClick={props.onClick}
      aria-current={active ? 'true' : undefined}
    >
      <span className="queue-row__text">
        <span className="eyebrow">
          <span className="mono">{incident.incidentId}</span>{' '}
          <span className="muted">{timeAgo(incident.openedAt, now)}</span>
        </span>
        <strong className="queue-row__suburb">{incident.suburb}</strong>
        <span className="queue-row__tags">
          <CausePill incident={incident} />
          <span className="muted small">
            {count(incident.meterCount)} {incident.meterCount === 1 ? 'meter' : 'meters'}
          </span>
        </span>
      </span>
      <span className="queue-row__conf">
        <strong className={review ? 'text-alert' : undefined}>
          {percent(incident.confidence)}
        </strong>
        <span className="muted tiny">confidence</span>
      </span>
    </button>
  );
}

function IncidentDetail(props: Props & { incident: Incident }) {
  const { incident, meters, incidents } = props;
  const review = needsReview(incident);
  const style = review ? REVIEW_STYLE : CAUSE_STYLE[incident.cause];
  const done = props.isDone(incident.incidentId);
  const doneText = props.doneText(incident);
  const [overriding, setOverriding] = useState(false);
  const saved = savedDollars(incident);
  // The other things an operator can do instead of what the engine recommends.
  const alternatives = OVERRIDE_CHOICES.filter((a) => a !== incident.action);
  const choice = chooseAction(incident.probabilities, incident.meterCount);
  const holding = incident.action === 'HOLD_AND_RECHECK';

  return (
    <section className="detail">
      <p className="breadcrumb muted small">
        Incidents / <span className="mono">{incident.incidentId}</span>
      </p>

      <div className="detail__head">
        <div>
          <h1>
            {incident.suburb} {CAUSE_STYLE[incident.cause].label.toLowerCase()}
          </h1>
          <p className="muted">
            {count(incident.meterCount)} {incident.meterCount === 1 ? 'meter' : 'meters'} ·
            transformer {incident.transformerIds.join(', ')} · opened{' '}
            {clockWithZone(incident.openedAt)}
          </p>
        </div>
        <div className="button-row">
          <div className="override">
            <button
              type="button"
              className="button button--ghost"
              aria-expanded={overriding}
              disabled={done}
              onClick={() => setOverriding((open) => !open)}
            >
              Override
            </button>
            {overriding && !done && (
              <div className="override__menu card" role="menu">
                <p className="muted small">Do this instead (saved with the incident):</p>
                {alternatives.map((action) => (
                  <button
                    key={action}
                    type="button"
                    role="menuitem"
                    className="override__item"
                    onClick={() => {
                      setOverriding(false);
                      props.onOverride(incident.incidentId, action);
                    }}
                  >
                    {ACTION_TEXT[action].button}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className={`button ${holding ? 'button--ghost' : 'button--primary'}`}
            onClick={() => props.onAct(incident.incidentId)}
            disabled={done}
          >
            <Icon name={done ? 'check' : 'zap'} />
            {done ? doneText : ACTION_TEXT[incident.action].button}
          </button>
        </div>
      </div>

      <div className="detail__row">
        <article className="card likely-cause">
          <span className="eyebrow eyebrow--caps">Likely cause</span>
          <h2 className="likely-cause__name">
            <CauseMark cause={incident.cause} />
            {CAUSE_STYLE[incident.cause].label}
            <span style={{ color: style.color }}>{percent(incident.confidence)}</span>
            {review && <CausePill incident={incident} />}
          </h2>
          <p className="muted small">
            {review
              ? 'Below the 60% bar: an operator should check it before anyone is sent.'
              : 'Over the 60% bar, so the engine recommends an action.'}
          </p>
          <ProbabilityBars incident={incident} />
        </article>

        <article className="card mini-map">
          {/* key= makes React build a fresh map when the incident changes, so it re-zooms. */}
          <MeterMap
            key={incident.incidentId}
            meters={meters}
            incidents={incidents}
            selectedId={incident.incidentId}
            focusId={incident.incidentId}
          />
          <button
            type="button"
            className="map-overlay map-overlay--top map-overlay--button"
            onClick={() => props.onShowOnMap(incident.incidentId)}
          >
            <Icon name="map" /> Open on map
          </button>
        </article>
      </div>

      <div className="detail__row detail__row--bottom">
        <article className="action-card">
          <span className="eyebrow eyebrow--caps">Recommended action</span>
          <h2 className="action-card__title">{actionSentence(incident)}</h2>
          <p className="action-card__why">
            {review
              ? `Only ${percent(incident.confidence)} sure, below the 60% needed to act alone.`
              : holding
                ? `Rechecks at ${clockWithZone(recheckAt(incident))}. Lone meters often come back by themselves, so nobody is sent before then.`
                : `Expected extra cost ${dollars(choice.cost)}. The next best option (${humanise(
                    choice.runnerUp,
                  )}) would cost about ${dollars(choice.runnerUpCost)}.`}
          </p>
          {saved > 0 && (
            <p className="action-card__saved small">
              Expected saving <b>{dollars(saved)}</b> against sending a technician to each silent
              transformer (same cost model).
            </p>
          )}
        </article>

        <EvidenceTimeline incident={incident} />
      </div>

      <IncidentTimeline
        incident={incident}
        refreshKey={`${incident.updatedAt}|${doneText}|${done}`}
      />
    </section>
  );
}
