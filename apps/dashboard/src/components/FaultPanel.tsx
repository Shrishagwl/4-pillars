import { useState } from 'react';
import {
  FAULTS,
  type FaultKind,
  getDemoKey,
  isBusy,
  KeyNeeded,
  randomSeed,
  scenarioName,
  setDemoKey,
  type TwinStatus,
  twin,
} from '../data/twin.ts';
import { DemoKeyField } from './DemoKeyField.tsx';
import { Icon } from './Icon.tsx';

interface Props {
  status: TwinStatus | null;
  /** Left out when the panel is part of a page rather than a pop-up. */
  onClose?: () => void;
  /** Called after starting or stopping, so the status updates straight away. */
  onChanged: () => void;
}

/** The small panel under "Inject fault": pick a fault, and the twin breaks something now. */
export function FaultPanel({ status, onClose, onChanged }: Props) {
  const [kind, setKind] = useState<FaultKind>('power');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Read the key from the tab's storage on every render, not once when the panel opens: the key
  // can be saved in another box on the same page (Scenario files), and the panel must see it.
  const [, setKeyVersion] = useState(0);
  const hasKey = getDemoKey() !== '';
  const busy = isBusy(status);

  async function run(action: () => Promise<unknown>) {
    setSending(true);
    setError(null);
    try {
      await action();
      onChanged();
      if (!busy) onClose?.(); // after injecting, close and let the map show what happens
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

  return (
    <div className="fault-panel card" role="dialog" aria-label="Inject a fault">
      <header className="fault-panel__head">
        <h2 className="card-title">Inject a fault</h2>
        {onClose && (
          <button type="button" className="link-button small" onClick={onClose}>
            Close
          </button>
        )}
      </header>

      {busy ? (
        <>
          <p className="small">
            The twin is playing <strong>{scenarioName(status?.scenario)}</strong> ({status?.sent} of{' '}
            {status?.total} reports sent). Only one run at a time.
          </p>
          <button
            type="button"
            className="button button--ghost"
            disabled={sending}
            onClick={() => run(twin.stop)}
          >
            <Icon name="stop" /> Stop it
          </button>
        </>
      ) : (
        <>
          <p className="muted small">
            The digital twin breaks something right now. Its meters report through fake Telstra into
            the engine, just like the real thing.
          </p>
          <fieldset className="fault-options">
            <legend className="sr-only">Fault</legend>
            {FAULTS.map((f) => (
              <label
                key={f.kind}
                className={`fault-option${kind === f.kind ? ' fault-option--active' : ''}`}
              >
                <input
                  type="radio"
                  name="fault"
                  value={f.kind}
                  checked={kind === f.kind}
                  onChange={() => setKind(f.kind)}
                />
                <strong>{f.label}</strong>
                <span className="muted small">{f.what}</span>
              </label>
            ))}
          </fieldset>
          {!hasKey && <DemoKeyField onChange={() => setKeyVersion((v) => v + 1)} />}
          <button
            type="button"
            className="button button--primary"
            disabled={sending || !hasKey}
            onClick={() => run(() => twin.inject(kind, randomSeed()))}
          >
            <Icon name="play" /> {sending ? 'Starting...' : 'Inject now'}
          </button>
        </>
      )}

      {error && <p className="small text-alert">{error}</p>}
    </div>
  );
}
