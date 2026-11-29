/**
 * Operator actions, saved in ingest-api so they survive a refresh and leave an audit trail:
 *
 *   POST {VITE_INGEST_URL}/incidents/:id/actions   { action }   (needs the demo key)
 *   GET  {VITE_INGEST_URL}/incidents/:id/history                every verdict + every action
 *
 * With mock data there is no backend, so actions only live on this screen.
 */
import { SOURCE } from './source.ts';
import { getDemoKey } from './twin.ts';

const INGEST_URL = (import.meta.env.VITE_INGEST_URL ?? 'http://localhost:8081').replace(/\/$/, '');

export const UNDO = 'UNDO';
/** The operator chose a different action than the engine's; the chosen one goes in the note. */
export const OVERRIDE = 'OVERRIDE';

export type Saved = 'saved' | 'key-needed' | 'failed' | 'local';

/** Record what the operator did. Never throws: the screen already shows it either way. */
export async function recordAction(
  incidentId: string,
  action: string,
  note?: string,
): Promise<Saved> {
  if (SOURCE !== 'api') return 'local';
  try {
    const key = getDemoKey();
    const res = await fetch(`${INGEST_URL}/incidents/${encodeURIComponent(incidentId)}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(key ? { 'x-api-key': key } : {}) },
      body: JSON.stringify(note ? { action, note } : { action }),
    });
    if (res.status === 401) return 'key-needed';
    return res.ok ? 'saved' : 'failed';
  } catch {
    return 'failed';
  }
}

export interface History {
  openedAt: string;
  closedAt: string | null;
  closeReason: string | null;
  verdicts: {
    at: string;
    cause: string;
    confidence: number;
    action: string;
    meterCount?: number;
  }[];
  actions: { at: string; action: string; note: string | null; actor: string }[];
}

/** Every verdict the engine gave this incident and everything operators did, or null. */
export async function fetchHistory(incidentId: string): Promise<History | null> {
  if (SOURCE !== 'api') return null;
  try {
    const res = await fetch(`${INGEST_URL}/incidents/${encodeURIComponent(incidentId)}/history`);
    return res.ok ? ((await res.json()) as History) : null;
  } catch {
    return null;
  }
}

/** Whether the operator's last action still stands (not undone), and the override if it was one. */
export async function wasActedOn(
  incidentId: string,
): Promise<{ done: boolean; override?: string }> {
  const history = await fetchHistory(incidentId);
  // Only what was done about the incident counts; assigning an owner (ASSIGN) isn't acting on it.
  const last = history?.actions.filter((a) => a.action !== 'ASSIGN').at(-1);
  if (!last || last.action === UNDO) return { done: false };
  return last.action === OVERRIDE
    ? { done: true, override: last.note ?? undefined }
    : { done: true };
}
