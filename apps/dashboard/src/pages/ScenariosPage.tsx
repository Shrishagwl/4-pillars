import { useEffect, useState } from 'react';
import { DemoKeyField } from '../components/DemoKeyField.tsx';
import { FaultPanel } from '../components/FaultPanel.tsx';
import { Icon } from '../components/Icon.tsx';
import {
  CONTROLS_AVAILABLE,
  isBusy,
  KeyNeeded,
  SCENARIO_TEXT,
  scenarioName,
  setDemoKey,
  type TwinStatus,
  twin,
  useTwinStatus,
} from '../data/twin.ts';
import type { Incident } from '../types.ts';
import { CAUSE_STYLE } from '../utils/causes.ts';
import { confidence, count } from '../utils/format.ts';

interface Props {
  incidents: Incident[];
  onOpenIncident: (incidentId: string) => void;
}

/** Scenarios tab (task 7): play the twin's scenario files and check the engine's answer. */
export function ScenariosPage({ incidents, onOpenIncident }: Props) {
  const { status, error: statusError, refresh } = useTwinStatus(true);
  const [names, setNames] = useState<string[]>([]);
  const [seed, setSeed] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [, setKeyVersion] = useState(0); // re-render when the key is saved or forgotten
  const busy = isBusy(status);

  useEffect(() => {
    if (!CONTROLS_AVAILABLE) return;
    twin
      .scenarios()
      .then(setNames)
      .catch((err: Error) => setError(err.message));
  }, []);

  async function run(action: () => Promise<unknown>) {
    setSending(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (err) {
      if (err instanceof KeyNeeded) {
        setDemoKey(''); // the saved key was wrong, so ask for it again
        setKeyVersion((v) => v + 1);
      }
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  if (!CONTROLS_AVAILABLE) {
    return (
      <main className="page scenarios">
        <h1>Scenarios</h1>
        <p className="card muted">
          Scenario controls need the live backend. Build the dashboard with{' '}
          <code>VITE_DATA_SOURCE=api</code> (Docker Compose does this for you).
        </p>
      </main>
    );
  }

  return (
    <main className="page scenarios">
      <div className="page-header">
        <div>
          <h1>Scenarios</h1>
          <p className="muted">
            Play a scenario on the digital twin. Its meters report through fake Telstra into the
            engine, exactly like the live system, and the twin's answer key shows if the engine got
            it right.
          </p>
        </div>
      </div>

      <div className="scenarios__grid">
        <section className="card scenarios__now" aria-label="Now playing">
          <h2 className="card-title">Now playing</h2>
          <RunStatus status={status} incidents={incidents} onOpenIncident={onOpenIncident} />
          {busy && (
            <button
              type="button"
              className="button button--ghost"
              disabled={sending}
              onClick={() => run(twin.stop)}
            >
              <Icon name="stop" /> Stop
            </button>
          )}
          {statusError && <p className="small text-alert">{statusError}</p>}
        </section>

        <section className="card scenarios__list" aria-label="Scenario files">
          <header className="scenarios__list-head">
            <h2 className="card-title">Scenario files</h2>
            <label className="small muted seed">
              Seed
              <input
                type="number"
                min={0}
                value={seed}
                onChange={(e) => setSeed(Math.max(0, Number(e.target.value) || 0))}
              />
            </label>
          </header>
          <DemoKeyField onChange={() => setKeyVersion((v) => v + 1)} />
          <ul>
            {names.map((name) => (
              <li key={name} className="scenario-row">
                <span>
                  <strong>{SCENARIO_TEXT[name]?.label ?? name}</strong>
                  <span className="muted small"> {SCENARIO_TEXT[name]?.what ?? ''}</span>
                </span>
                <button
                  type="button"
                  className="button button--ghost"
                  disabled={busy || sending}
                  onClick={() => run(() => twin.start(name, seed))}
                >
                  <Icon name="play" /> Play
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small">
            The same seed plays the same run every time, which makes demos repeatable.
          </p>
          {error && <p className="small text-alert">{error}</p>}
        </section>

        <div className="scenarios__quick">
          <FaultPanel status={status} onChanged={refresh} />
        </div>
      </div>
    </main>
  );
}

/** What the twin is doing, what it really broke, and whether the engine agrees. */
function RunStatus(props: {
  status: TwinStatus | null;
  incidents: Incident[];
  onOpenIncident: (incidentId: string) => void;
}) {
  const { status, incidents } = props;
  if (!status || status.state === 'idle') {
    return <p className="muted small">Nothing is playing. Start a scenario or inject a fault.</p>;
  }

  const progress = status.total ? status.sent / status.total : 0;
  const truth = status.answer_key[0];
  // The engine's incident for this run: the one that shares meters with the answer key.
  const found = truth
    ? incidents.find((i) => i.meterIds.some((id) => truth.meterIds.includes(id)))
    : undefined;

  return (
    <div className="run-status">
      <p>
        <strong>{scenarioName(status.scenario)}</strong>{' '}
        <span className="muted small">seed {status.seed}</span>
        <span className={`run-state run-state--${status.state}`}>{status.state}</span>
      </p>
      <div
        className="run-progress"
        role="progressbar"
        aria-label="Reports sent"
        aria-valuemin={0}
        aria-valuemax={status.total}
        aria-valuenow={status.sent}
      >
        <span style={{ width: `${progress * 100}%` }} />
      </div>
      <p className="muted small">
        {count(status.sent)} of {count(status.total)} Loss of Connectivity reports sent
      </p>

      {truth && (
        <dl className="run-check">
          <dt>What the twin broke</dt>
          <dd>
            {CAUSE_STYLE[truth.cause]?.label ?? truth.cause} on {truth.target} (
            {count(truth.meterIds.length)} {truth.meterIds.length === 1 ? 'meter' : 'meters'})
          </dd>
          <dt>What the engine says</dt>
          <dd>
            {found ? (
              <>
                {CAUSE_STYLE[found.cause].label}, {confidence(found.confidence)}{' '}
                {found.cause === truth.cause ? (
                  <span className="run-match run-match--yes">
                    <Icon name="check" /> matches
                  </span>
                ) : (
                  <span className="run-match run-match--no">does not match (yet)</span>
                )}{' '}
                <button
                  type="button"
                  className="link-button small"
                  onClick={() => props.onOpenIncident(found.incidentId)}
                >
                  Open incident
                </button>
              </>
            ) : (
              <span className="muted">Waiting for the first reports...</span>
            )}
          </dd>
        </dl>
      )}
      {status.error && <p className="small text-alert">{status.error}</p>}
    </div>
  );
}
