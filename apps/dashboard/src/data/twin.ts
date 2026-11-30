/**
 * Scenario controls (task 7): start scenarios and inject faults on the digital twin.
 *
 * The browser never talks to the twin directly. On Google Cloud the twin is private, so every
 * call goes to ingest-api's /twin/... routes, which pass it on to the twin:
 *
 *   GET  /twin/scenarios          the scenario files            (open)
 *   GET  /twin/scenarios/current  what is playing now           (open)
 *   POST /twin/scenarios          start a scenario file         (needs the demo key)
 *   POST /twin/faults             inject one fault, now         (needs the demo key)
 *   POST /twin/scenarios/stop     stop what is playing          (needs the demo key)
 *
 * The "demo key" is ingest-api's admin key. The operator types it once; it is kept in
 * sessionStorage, so it is forgotten when the tab closes and never ends up in the code.
 */
import { useCallback, useEffect, useState } from 'react';
import type { Cause } from '../types.ts';
import { INGEST_URL, SOURCE } from './source.ts';

export type FaultKind = 'power' | 'network' | 'meter' | 'tamper';

/** The twin's Status (services/twin/src/twin/service.py). */
export interface TwinStatus {
  state: 'idle' | 'preparing' | 'playing' | 'finished' | 'stopped' | 'failed';
  scenario: string | null;
  seed: number | null;
  started_at: string | null;
  fault_at: string | null;
  sent: number;
  total: number;
  error: string | null;
  /** What the twin really broke. The engine never sees this; we show it to check the engine. */
  answer_key: { cause: Cause; target: string; startedAt: string; meterIds: string[] }[];
}

/** Scenario controls only work against the live backend, not with mock data. */
export const CONTROLS_AVAILABLE = SOURCE === 'api';

export const FAULTS: { kind: FaultKind; label: string; what: string }[] = [
  { kind: 'power', label: 'Power outage', what: 'A street transformer fails' },
  { kind: 'network', label: 'Network outage', what: 'Telstra loses most of one suburb' },
  { kind: 'meter', label: 'Meter fault', what: 'One meter dies on its own' },
  { kind: 'tamper', label: 'Tamper', what: 'A meter is taken and turns up elsewhere' },
];

/** Friendly names for the twin's scenario files (services/twin/scenarios/*.yaml). */
export const SCENARIO_TEXT: Record<string, { label: string; what: string }> = {
  'power-outage': {
    label: 'Power outage',
    what: 'One transformer fails; power is back 1 to 2 hours later',
  },
  'network-outage': {
    label: 'Network outage',
    what: 'Telstra loses a suburb; the outage is listed after a delay',
  },
  'meter-failure': { label: 'Meter failure', what: 'Single meters fail at random times' },
  tamper: { label: 'Tamper', what: 'A meter goes quiet, then its SIM turns up somewhere else' },
  'normal-day': { label: 'Normal day', what: 'No faults, just everyday signal blips' },
  quiet: { label: 'Quiet', what: 'Nothing happens: a baseline' },
  'storm-night': {
    label: 'Storm night',
    what: 'Three transformers trip, a Brunswick cell goes down and two meters fail, on a noisy evening',
  },
  // What "Inject fault" plays: one fault, starting now.
  'live-power': { label: 'Injected power cut', what: '' },
  'live-network': { label: 'Injected network outage', what: '' },
  'live-meter': { label: 'Injected meter fault', what: '' },
  'live-tamper': { label: 'Injected tamper', what: '' },
};

/** A scenario's name as people say it ("Storm night", "Injected meter fault"). */
export function scenarioName(name: string | null | undefined): string {
  return (name && SCENARIO_TEXT[name]?.label) ?? name ?? '';
}

// ---------- The demo key ----------

const KEY_NAME = 'pillars-demo-key';

export function getDemoKey(): string {
  try {
    return sessionStorage.getItem(KEY_NAME) ?? '';
  } catch {
    return ''; // storage can be blocked (private mode, some embeds)
  }
}

export function setDemoKey(key: string): void {
  try {
    if (key) sessionStorage.setItem(KEY_NAME, key);
    else sessionStorage.removeItem(KEY_NAME);
  } catch {
    // nothing to do: the key just won't be remembered
  }
}

// ---------- Calls ----------

/** Thrown when ingest-api says the demo key is missing or wrong, so the UI can ask for it. */
export class KeyNeeded extends Error {}

async function call<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const key = getDemoKey();
  const res = await fetch(`${INGEST_URL}/twin${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(key && method === 'POST' ? { 'x-api-key': key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) throw new KeyNeeded('The demo key is missing or wrong.');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // FastAPI puts its message in `detail`, ingest-api in `error`.
    throw new Error(data.detail ?? data.error ?? `The twin answered ${res.status}`);
  }
  return data as T;
}

export const twin = {
  scenarios: () => call<{ scenarios: string[] }>('GET', '/scenarios').then((d) => d.scenarios),
  current: () => call<TwinStatus>('GET', '/scenarios/current'),
  start: (name: string, seed: number) => call<TwinStatus>('POST', '/scenarios', { name, seed }),
  inject: (kind: FaultKind, seed: number) => call<TwinStatus>('POST', '/faults', { kind, seed }),
  stop: () => call<TwinStatus>('POST', '/scenarios/stop'),
};

/** True while the twin is busy with a run (only one run at a time). */
export function isBusy(status: TwinStatus | null): boolean {
  return status?.state === 'preparing' || status?.state === 'playing';
}

/** A random seed, so each injected fault hits a different transformer or meter. */
export function randomSeed(): number {
  return Math.floor(Math.random() * 100_000);
}

/**
 * Asks the twin what it is doing every couple of seconds while `active` is true.
 * Call `refresh()` right after starting or stopping something to update straight away.
 */
export function useTwinStatus(active: boolean, everyMs = 2000) {
  const [status, setStatus] = useState<TwinStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await twin.current());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    if (!active || !CONTROLS_AVAILABLE) return;
    // Wait for each answer before asking again. With setInterval, a slow twin (10 s timeouts)
    // stacked up five requests at once and used up the browser's six connections to ingest-api,
    // so the meter list and the live stream couldn't get through.
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      await refresh();
      if (!stopped) timer = setTimeout(loop, everyMs);
    };
    loop();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [active, everyMs, refresh]);

  return { status, error, refresh };
}
