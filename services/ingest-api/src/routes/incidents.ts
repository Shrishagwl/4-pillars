import type { Verdict } from '@4p/contracts';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyReply } from 'fastify';
import { Type } from 'typebox';
import type { IngestStore, MeterRow } from '../db/store.js';
import { idToken } from '../publisher.js';
import { hasApiKey } from './meters.js';

/** The dashboard's Incident (apps/dashboard/src/types.ts): a Verdict plus where it is. */
export interface DashboardIncident extends Verdict {
  suburb: string;
  postcode: string;
  transformerIds: string[];
  meterIds: string[];
  openedAt: string;
  /** When the engine gave its first verdict (openedAt is when the first meter went quiet). */
  firstVerdictAt?: string;
  /** When the engine first recommended something other than "hold and recheck" (null until then). */
  firstActionAt?: string | null;
}

/** A recently closed incident: the last verdict, plus when and why it closed. */
export interface ClosedIncident extends DashboardIncident {
  closedAt: string;
  closeReason: string | null;
}

/** What the engine's GET /incidents returns per incident. */
interface EngineIncident extends Verdict {
  openedAt: string;
  firstVerdictAt?: string;
  firstActionAt?: string | null;
  closedAt: string | null;
  closeReason?: string | null;
  meterIds: string[];
  transformerIds: string[];
  suburbs: string[];
}

type Fetch = typeof fetch;

export interface IncidentOptions {
  engineUrl: string;
  store?: IngestStore;
  fetch?: Fetch;
  /** How often the live stream asks the engine for changes. */
  pollMs?: number;
  /** Required in x-api-key to record an operator action, when set (ADMIN_API_KEY). */
  apiKey?: string;
}

const IdParams = Type.Object({ id: Type.String({ pattern: '^[A-Za-z0-9-]{1,40}$' }) });

const ActionBody = Type.Object({
  action: Type.String({ minLength: 1, maxLength: 60 }),
  actor: Type.Optional(Type.String({ minLength: 1, maxLength: 60 })),
  note: Type.Optional(Type.String({ maxLength: 500 })),
});

function mostCommon(values: string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function place(i: EngineIncident, byId: Map<string, MeterRow>) {
  const known = i.meterIds.map((id) => byId.get(id)).filter((m) => m !== undefined);
  const suburb = mostCommon(known.map((m) => m.suburb)) ?? i.suburbs[0] ?? '';
  const postcode = known.find((m) => m.suburb === suburb)?.postcode ?? '';
  return { suburb, postcode };
}

/** Turn the engine's open incidents into the dashboard's shape, using our meter table for places. */
export function toDashboard(incidents: EngineIncident[], meters: MeterRow[]): DashboardIncident[] {
  const byId = new Map(meters.map((m) => [m.meterId, m]));
  return incidents
    .filter((i) => i.closedAt === null)
    .map((i) => {
      const { closedAt: _closed, closeReason: _reason, suburbs: _suburbs, ...verdict } = i;
      return { ...verdict, ...place(i, byId) };
    })
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt)); // newest first
}

/**
 * The incidents the engine closed in the last hour, newest first, so the dashboard can show
 * them as resolved instead of them just disappearing.
 */
export function toClosed(incidents: EngineIncident[], meters: MeterRow[]): ClosedIncident[] {
  const byId = new Map(meters.map((m) => [m.meterId, m]));
  return incidents
    .filter((i): i is EngineIncident & { closedAt: string } => i.closedAt !== null)
    .map((i) => {
      const { suburbs: _suburbs, closeReason, ...verdict } = i;
      return { ...verdict, ...place(i, byId), closeReason: closeReason ?? null };
    })
    .sort((a, b) => b.closedAt.localeCompare(a.closedAt));
}

// The dashboard is served from another origin (Firebase, or :3000 locally) and only reads.
function allowBrowsers(reply: FastifyReply) {
  reply.header('access-control-allow-origin', '*');
}

export const incidentRoutes: FastifyPluginAsyncTypebox<IncidentOptions> = async (app, opts) => {
  const fetchImpl = opts.fetch ?? fetch;
  const pollMs = opts.pollMs ?? 2000;

  async function load(): Promise<{ incidents: DashboardIncident[]; closed: ClosedIncident[] }> {
    const url = `${opts.engineUrl.replace(/\/$/, '')}/incidents`;
    const res = await fetchImpl(url, {
      headers: await idToken(url, fetchImpl),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`engine answered ${res.status}`);
    const body = (await res.json()) as { incidents: EngineIncident[] };
    const meters = opts.store ? await opts.store.listMeters() : [];
    return {
      incidents: toDashboard(body.incidents, meters),
      closed: toClosed(body.incidents, meters),
    };
  }

  app.get('/incidents', async (_req, reply) => {
    allowBrowsers(reply);
    try {
      return await load(); // { incidents (open), closed (last hour) }
    } catch (err) {
      reply.log.warn({ err: String(err) }, 'engine not reachable for incidents');
      return reply.code(502).send({ error: 'ENGINE_UNAVAILABLE' });
    }
  });

  // Server-sent events: the dashboard opens one connection and gets the full list again
  // whenever anything changes. One poll of the engine is shared by every open connection.
  const clients = new Set<FastifyReply>();
  let timer: NodeJS.Timeout | null = null;

  // Two events: `incidents` (open, the same array as always) and `closed` (the last hour).
  // A third, `engine-down`, says when the engine stopped answering: the list the dashboard has is
  // frozen from that moment, and the operator needs to know it isn't live any more.
  let lastFrames = '';
  let downFrame = '';
  async function poll() {
    try {
      const { incidents, closed } = await load();
      const open = JSON.stringify(incidents);
      const frames = `event: incidents\ndata: ${open}\n\nevent: closed\ndata: ${JSON.stringify(closed)}\n\n`;
      downFrame = '';
      if (frames !== lastFrames) {
        lastFrames = frames;
        for (const c of clients) c.raw.write(frames);
      } else {
        for (const c of clients) c.raw.write(': still here\n\n'); // keeps proxies from closing it
      }
    } catch (err) {
      app.log.warn({ err: String(err) }, 'engine not reachable for the live stream');
      if (!downFrame) {
        downFrame = `event: engine-down\ndata: ${JSON.stringify({ since: new Date().toISOString() })}\n\n`;
        lastFrames = ''; // so the full list goes out again as soon as the engine is back
        for (const c of clients) c.raw.write(downFrame);
      } else {
        for (const c of clients) c.raw.write(': still here\n\n');
      }
    }
  }

  app.get('/incidents/stream', async (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'access-control-allow-origin': '*',
    });
    clients.add(reply);
    if (downFrame) reply.raw.write(downFrame);
    else if (lastFrames) reply.raw.write(lastFrames);
    if (!timer) {
      await poll();
      timer = setInterval(poll, pollMs);
    }
    req.raw.on('close', () => {
      clients.delete(reply);
      if (clients.size === 0 && timer) {
        clearInterval(timer);
        timer = null;
        lastFrames = '';
        downFrame = '';
      }
    });
  });

  // ---- the decision trail: what the engine said and what operators did, per incident ----

  app.options('/incidents/:id/actions', async (_req, reply) => {
    allowBrowsers(reply);
    reply.header('access-control-allow-methods', 'POST');
    reply.header('access-control-allow-headers', 'content-type, x-api-key');
    reply.header('access-control-max-age', '600');
    return reply.code(204).send();
  });

  app.post(
    '/incidents/:id/actions',
    { schema: { params: IdParams, body: ActionBody } },
    async (req, reply) => {
      allowBrowsers(reply);
      if (!opts.store) return reply.code(503).send({ error: 'No database configured' });
      if (!hasApiKey(req.headers['x-api-key'] as string | undefined, opts.apiKey ?? '')) {
        return reply.code(401).send({ error: 'Demo key missing or wrong' });
      }
      const row = await opts.store.addAction({ incidentId: req.params.id, ...req.body });
      return reply.code(201).send(row);
    },
  );

  app.get('/incidents/:id/history', { schema: { params: IdParams } }, async (req, reply) => {
    allowBrowsers(reply);
    const url = `${opts.engineUrl.replace(/\/$/, '')}/incidents/${encodeURIComponent(req.params.id)}/history`;
    let engine: { verdicts?: unknown[] } & Record<string, unknown> = { verdicts: [] };
    try {
      const res = await fetchImpl(url, {
        headers: await idToken(url, fetchImpl),
        signal: AbortSignal.timeout(5000),
      });
      if (res.status === 404) return reply.code(404).send({ error: 'No such incident' });
      if (!res.ok) throw new Error(`engine answered ${res.status}`);
      engine = (await res.json()) as typeof engine;
    } catch (err) {
      reply.log.warn({ err: String(err) }, 'engine not reachable for history');
      return reply.code(502).send({ error: 'ENGINE_UNAVAILABLE' });
    }
    const actions = opts.store ? await opts.store.actionsFor(req.params.id) : [];
    return { ...engine, actions };
  });

  app.addHook('onClose', async () => {
    if (timer) clearInterval(timer);
    for (const c of clients) c.raw.end();
  });
};
