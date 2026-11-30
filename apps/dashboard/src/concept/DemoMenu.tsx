/**
 * The demo controls, kept out of the operator's tabs: a small menu in the header that plays a
 * scenario on the digital twin, so the map reacts on the same screen. No key needed: it uses
 * ingest-api's /demo routes, which only play the twin's own scenario files on seed 1 and leave a
 * run alone for its first minute. The full Scenarios page (fault injection, answer key) still
 * asks for the demo key and is one link away.
 */
import { useEffect, useState } from 'react';
import { INGEST_URL } from '../data/source.ts';
import {
  CONTROLS_AVAILABLE,
  isBusy,
  SCENARIO_TEXT,
  scenarioName,
  twin,
  useTwinStatus,
} from '../data/twin.ts';
import { count } from '../utils/format.ts';
import { Popover } from './Popover.tsx';

const SEED = 1; // the same run every time, so the demo is repeatable (ingest-api fixes it too)

async function demo(path: string, body?: object): Promise<void> {
  const res = await fetch(`${INGEST_URL}/demo${path}`, {
    method: 'POST',
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error ?? data.detail ?? `The twin answered ${res.status}`);
  }
}

export function DemoMenu({ onOpenScenarios }: { onOpenScenarios: () => void }) {
  const { status, refresh } = useTwinStatus(CONTROLS_AVAILABLE, 4000);
  const [names, setNames] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const busy = isBusy(status);

  useEffect(() => {
    if (!CONTROLS_AVAILABLE) return;
    twin
      .scenarios()
      .then(setNames)
      .catch((err: Error) => setError(err.message));
  }, []);

  if (!CONTROLS_AVAILABLE) return null;

  async function run(action: () => Promise<unknown>) {
    setSending(true);
    setError(null);
    try {
      await action();
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  const label = busy ? (
    <>
      <i className="cx-demo__dot" aria-hidden="true" /> {scenarioName(status?.scenario)} playing
    </>
  ) : (
    'Run a scenario'
  );

  return (
    <Popover label={label} buttonClass="cx-demo" panelLabel="Demo scenarios">
      {(close) => (
        <>
          <h2 className="cx-pop__title">Demo: play a scenario on the digital twin</h2>
          {busy && status ? (
            <div className="cx-demo__now">
              <p>
                <b>{scenarioName(status.scenario)}</b> · {count(status.sent)} of{' '}
                {count(status.total)} reports sent
              </p>
              <button
                type="button"
                className="cx-btn"
                disabled={sending}
                onClick={() => run(() => demo('/scenarios/stop'))}
              >
                Stop
              </button>
            </div>
          ) : (
            <>
              <ul className="cx-demo__list">
                {names.map((name) => (
                  <li key={name}>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={() => run(() => demo('/scenarios', { name }))}
                    >
                      <b>{SCENARIO_TEXT[name]?.label ?? name}</b>
                      <span>{SCENARIO_TEXT[name]?.what ?? ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="cx-pop__note">Seed {SEED}: the same run every time.</p>
            </>
          )}
          {error && (
            <p className="cx-pop__error" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="cx-link cx-link--text"
            onClick={() => {
              close();
              onOpenScenarios();
            }}
          >
            More scenario controls
          </button>
        </>
      )}
    </Popover>
  );
}
