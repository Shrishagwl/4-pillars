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

export type Saved = 'saved' | 'key-needed' | 'failed' | 'local';

/** Record what the operator did. Never throws: the screen already shows it either way. */
export async function recordAction(incidentId: string, action: string): Promise<Saved> {
  if (SOURCE !== 'api') return 'local';
  try {
    const key = getDemoKey();
    const res = await fetch(`${INGEST_URL}/incidents/${encodeURIComponent(incidentId)}/actions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(key ? { 'x-api-key': key } : {}) },
      body: JSON.stringify({ action }),
    });
    if (res.status === 401) return 'key-needed';
    return res.ok ? 'saved' : 'failed';
  } catch {
    return 'failed';
  }
}

/** True if the operator's last action on this incident was a dispatch that wasn't undone. */
export async function wasActedOn(incidentId: string): Promise<boolean> {
  if (SOURCE !== 'api') return false;
  try {
    const res = await fetch(`${INGEST_URL}/incidents/${encodeURIComponent(incidentId)}/history`);
    if (!res.ok) return false;
    const { actions = [] } = (await res.json()) as { actions?: { action: string }[] };
    const last = actions.at(-1);
    return last !== undefined && last.action !== UNDO;
  } catch {
    return false;
  }
}
