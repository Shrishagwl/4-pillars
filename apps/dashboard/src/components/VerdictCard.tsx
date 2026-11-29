import type { Incident } from '../types.ts';
import { ACTION_TEXT, CAUSE_STYLE, needsReview, REVIEW_STYLE, recheckAt } from '../utils/causes.ts';
import { clockWithZone, timeAgo } from '../utils/format.ts';
import { CauseMark } from './CauseMark.tsx';
import { CausePill } from './CausePill.tsx';
import { ProbabilityBars } from './ProbabilityBars.tsx';
import { TelstraSignals } from './TelstraSignals.tsx';

interface Props {
  incident: Incident;
  now: number;
  done: boolean;
  /** What the button says once acted on (the engine's action, or the operator's override). */
  doneText: string;
  onAct: () => void;
  onDetails: () => void;
}

/** The card on the right of the Overview: cause, confidence and what to do (task 6). */
export function VerdictCard({ incident, now, done, doneText, onAct, onDetails }: Props) {
  const review = needsReview(incident);
  // While the engine holds a lone meter, waiting IS the recommendation, so it isn't a button;
  // sending someone early is the override and gets the quieter button.
  const holding = incident.action === 'HOLD_AND_RECHECK';
  const color = review ? REVIEW_STYLE.color : CAUSE_STYLE[incident.cause].color;

  return (
    <article className="card verdict-card">
      <header className="verdict-card__head">
        <div>
          <span className="eyebrow">
            <span className="mono">{incident.incidentId}</span> · {timeAgo(incident.openedAt, now)}
          </span>
          <h2 className="verdict-card__title">{incident.suburb}</h2>
        </div>
        {review && <CausePill incident={incident} />}
      </header>

      {/* The verdict as words and one number, not a progress ring. The bars below show the rest. */}
      <p className="verdict-card__verdict">
        <CauseMark cause={incident.cause} />
        <span>
          {CAUSE_STYLE[incident.cause].label}
          <span className="verdict-card__pct" style={{ color }}>
            {' '}
            {Math.round(incident.confidence * 100)}%
          </span>
        </span>
      </p>
      <p className="muted small verdict-card__bar">
        {review
          ? 'Below the 60% bar, so the engine asks an operator to decide.'
          : 'Over the 60% bar, so the engine recommends an action.'}
      </p>

      {incident.summary && (
        <section className="verdict-card__summary">
          <h3 className="eyebrow eyebrow--caps">Summary</h3>
          <p className="small">{incident.summary}</p>
          {incident.notice && (
            <>
              <h3 className="eyebrow eyebrow--caps verdict-card__notice">Draft customer notice</h3>
              <p className="small muted">{incident.notice}</p>
            </>
          )}
        </section>
      )}

      <TelstraSignals incident={incident} />

      <ProbabilityBars incident={incident} />

      {holding && !done && (
        <p className="hold-status" role="status">
          <span className="hold-status__dot" aria-hidden="true" />
          Holding. Rechecks at {clockWithZone(recheckAt(incident))}; if the meter is still silent,
          the engine will recommend sending a technician.
        </p>
      )}

      <div className="button-row">
        <button
          type="button"
          className={`button ${holding ? 'button--ghost' : 'button--primary'}`}
          onClick={onAct}
          disabled={done}
        >
          {done ? doneText : ACTION_TEXT[incident.action].button}
        </button>
        <button type="button" className="button button--ghost" onClick={onDetails}>
          Details
        </button>
      </div>
    </article>
  );
}
