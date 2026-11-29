/**
 * Where the dashboard's data comes from. Mock data is still the default, so the dashboard runs
 * with nothing else started. Build with VITE_DATA_SOURCE=api to use the live backend:
 *
 *   GET  {VITE_INGEST_URL}/meters            the map
 *   GET  {VITE_INGEST_URL}/incidents         the incidents right now
 *   SSE  {VITE_INGEST_URL}/incidents/stream  the list again every time it changes
 *
 * The browser's EventSource reconnects by itself if the connection drops.
 */
import { useEffect, useState } from 'react';
import type { ClosedIncident, Incident, Meter } from '../types.ts';
import { clockWithZone } from '../utils/format.ts';
import { createMockData, type DashboardData } from './mockData.ts';

export type Source = 'mock' | 'api';

export const SOURCE: Source = import.meta.env.VITE_DATA_SOURCE === 'api' ? 'api' : 'mock';
export const INGEST_URL = (import.meta.env.VITE_INGEST_URL ?? 'http://localhost:8081').replace(
  /\/$/,
  '',
);

const mock = SOURCE === 'mock' ? createMockData() : null;

export interface LiveData extends DashboardData {
  /** False until the first answer from the backend; always true for mock data. */
  ready: boolean;
  /** Set when the list on screen may be out of date (backend or engine not answering). */
  error: string | null;
  /** Incidents the engine closed in the last hour (empty for mock data). */
  closed: ClosedIncident[];
}

export function useDashboardData(): LiveData {
  const [meters, setMeters] = useState<Meter[]>(mock?.meters ?? []);
  const [incidents, setIncidents] = useState<Incident[]>(mock?.incidents ?? []);
  const [ready, setReady] = useState(SOURCE === 'mock');
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState<ClosedIncident[]>([]);

  useEffect(() => {
    if (SOURCE === 'mock') return;
    let stopped = false;

    fetch(`${INGEST_URL}/meters`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`meters: ${res.status}`))))
      .then((body: { meters: Meter[] }) => !stopped && setMeters(body.meters))
      .catch((err: Error) => !stopped && setError(err.message));

    const stream = new EventSource(`${INGEST_URL}/incidents/stream`);
    stream.addEventListener('incidents', (event) => {
      gotList = true;
      setIncidents(JSON.parse((event as MessageEvent<string>).data));
      setReady(true);
      setError(null);
    });
    stream.addEventListener('closed', (event) => {
      setClosed(JSON.parse((event as MessageEvent<string>).data));
    });
    // When the engine stops answering, ingest says so; the list on screen is then frozen at that
    // moment, so the operator must be told it isn't live any more.
    let gotList = false;
    stream.addEventListener('engine-down', (event) => {
      const { since } = JSON.parse((event as MessageEvent<string>).data) as { since: string };
      setError(
        gotList
          ? `Not live: the engine stopped answering at ${clock(since)}. The incidents below are from before then.`
          : `Not live: the engine stopped answering at ${clock(since)}. Incidents will show once it is back.`,
      );
    });
    stream.onerror = () =>
      setError(
        `Not live: lost the connection at ${clock(new Date().toISOString())}, retrying. The incidents below may be out of date.`,
      );

    return () => {
      stopped = true;
      stream.close();
    };
  }, []);

  return { meters, incidents, ready, error, closed };
}

function clock(iso: string): string {
  return clockWithZone(iso); // "22:07 AEDT", like every other time on screen
}
