import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyReply } from 'fastify';
import { Type } from 'typebox';
import { idToken } from '../publisher.js';

/**
 * Demo scenarios without a key, so judges can press "Storm night" on the live site.
 *
 *   POST /demo/scenarios       start one of the twin's own scenario files, seed 1
 *   POST /demo/scenarios/stop  stop what is playing
 *
 * The browser never gets a key. ingest-api already calls the private twin with its own Google
 * ID token, the same way the other services talk to each other, so nothing secret is needed here.
 *
 * What a stranger can do with this is kept small:
 * - only scenario files the twin already has, by name, always seed 1 (the same run every time);
 * - a run that started less than a minute ago is left alone, so two people can't keep knocking
 *   each other's demo over. The time comes from the twin itself, so this holds on every instance;
 * - it only drives the simulated twin. Faults, meters and actions still need the admin key on
 *   the /twin, /meters and /incidents routes.
 */
export interface DemoOptions {
  twinUrl: string;
  fetch?: typeof fetch;
  /** Seconds a fresh run is protected. */
  protectSeconds?: number;
}

export const DEMO_SEED = 1;
const BUSY = new Set(['preparing', 'playing']);

const StartBody = Type.Object(
  { name: Type.String({ pattern: '^[a-z0-9-]{1,40}$' }) },
  { additionalProperties: false },
);

interface TwinStatus {
  state?: string;
  scenario?: string | null;
  started_at?: string | null;
}

export const demoRoutes: FastifyPluginAsyncTypebox<DemoOptions> = async (app, opts) => {
  const fetchImpl = opts.fetch ?? fetch;
  const base = opts.twinUrl.replace(/\/$/, '');
  const protectMs = (opts.protectSeconds ?? 60) * 1000;

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('access-control-allow-origin', '*');
    return payload;
  });

  async function twin(method: 'GET' | 'POST', path: string, body?: object) {
    const url = `${base}${path}`;
    const res = await fetchImpl(url, {
      method,
      headers: {
        ...(await idToken(url, fetchImpl)),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
  }

  /** If a run is in progress and started less than protectMs ago, say how long to wait. */
  function waitSeconds(status: TwinStatus): number {
    if (!status.state || !BUSY.has(status.state) || !status.started_at) return 0;
    const age = Date.now() - new Date(status.started_at).getTime();
    return age < protectMs ? Math.ceil((protectMs - age) / 1000) : 0;
  }

  function tooSoon(reply: FastifyReply, status: TwinStatus, wait: number) {
    reply.header('retry-after', String(wait));
    return reply.code(409).send({
      error: `${status.scenario ?? 'A scenario'} has just started. Try again in ${wait} s.`,
      retryAfter: wait,
    });
  }

  async function guarded(reply: FastifyReply, work: () => Promise<unknown>) {
    try {
      return await work();
    } catch (err) {
      app.log.warn({ err }, 'twin unreachable');
      return reply.code(502).send({ error: 'The twin is not reachable right now' });
    }
  }

  app.options('/demo/*', async (_req, reply) => {
    reply.header('access-control-allow-methods', 'POST');
    reply.header('access-control-allow-headers', 'content-type');
    reply.header('access-control-max-age', '600');
    return reply.code(204).send();
  });

  app.post('/demo/scenarios', { schema: { body: StartBody } }, (req, reply) =>
    guarded(reply, async () => {
      const list = await twin('GET', '/scenarios');
      const names = (list.json.scenarios as string[] | undefined) ?? [];
      if (!names.includes(req.body.name)) {
        return reply.code(404).send({ error: `No scenario called ${req.body.name}` });
      }
      const current = (await twin('GET', '/scenarios/current')).json as TwinStatus;
      const wait = waitSeconds(current);
      if (wait > 0) return tooSoon(reply, current, wait);
      if (current.state && BUSY.has(current.state)) await twin('POST', '/scenarios/stop');
      const started = await twin('POST', '/scenarios', { name: req.body.name, seed: DEMO_SEED });
      app.log.info({ scenario: req.body.name, status: started.status }, 'demo scenario started');
      return reply.code(started.status).send(started.json);
    }),
  );

  app.post('/demo/scenarios/stop', (_req, reply) =>
    guarded(reply, async () => {
      const current = (await twin('GET', '/scenarios/current')).json as TwinStatus;
      const wait = waitSeconds(current);
      if (wait > 0) return tooSoon(reply, current, wait);
      const stopped = await twin('POST', '/scenarios/stop');
      return reply.code(stopped.status).send(stopped.json);
    }),
  );
};
