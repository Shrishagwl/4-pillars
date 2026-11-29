import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyReply } from 'fastify';
import { Type } from 'typebox';
import { idToken } from '../publisher.js';
import { hasApiKey } from './meters.js';

/**
 * Scenario controls for the dashboard (task 7). The twin is private on Cloud Run and browsers
 * can't send Google ID tokens, so the dashboard asks ingest-api (public) and ingest-api passes
 * the request on to the twin with its own ID token.
 *
 *   GET  /twin/scenarios          scenario files the twin can play       (open, read only)
 *   GET  /twin/scenarios/current  what is playing now                    (open, read only)
 *   POST /twin/scenarios          start a scenario file by name          (needs x-api-key)
 *   POST /twin/faults             inject one fault, starting now         (needs x-api-key)
 *   POST /twin/scenarios/stop     stop what is playing                   (needs x-api-key)
 *
 * Starting and stopping need the same admin key as the other writes, so a stranger who finds
 * the public URL can't inject faults into the demo. Only scenario files by name are accepted,
 * never a whole scenario in the request.
 */
export interface TwinOptions {
  twinUrl: string;
  apiKey?: string;
  fetch?: typeof fetch;
}

const StartBody = Type.Object(
  {
    name: Type.String({ pattern: '^[a-z0-9-]{1,40}$' }),
    seed: Type.Optional(Type.Integer({ minimum: 0, maximum: 1_000_000 })),
  },
  { additionalProperties: false },
);

const FaultBody = Type.Object(
  {
    kind: Type.Union([
      Type.Literal('power'),
      Type.Literal('network'),
      Type.Literal('meter'),
      Type.Literal('tamper'),
    ]),
    target: Type.Optional(Type.String({ pattern: '^[A-Za-z0-9 -]{1,40}$' })),
    seed: Type.Optional(Type.Integer({ minimum: 0, maximum: 1_000_000 })),
    blips_per_hour: Type.Optional(Type.Number({ minimum: 0, maximum: 60 })),
  },
  { additionalProperties: false },
);

// The dashboard is on another origin (Firebase, or :3000 / :5173 locally).
function allowBrowsers(reply: FastifyReply) {
  reply.header('access-control-allow-origin', '*');
}

export const twinRoutes: FastifyPluginAsyncTypebox<TwinOptions> = async (app, opts) => {
  const fetchImpl = opts.fetch ?? fetch;
  const base = opts.twinUrl.replace(/\/$/, '');
  const apiKey = opts.apiKey ?? '';

  // Every reply from these routes, errors included, must say browsers may read it. This hook only
  // applies to the routes in this file (Fastify keeps a plugin's hooks to itself).
  app.addHook('onSend', async (_req, reply, payload) => {
    allowBrowsers(reply);
    return payload;
  });

  /** Call the twin and hand its answer (status code and JSON) straight back. */
  async function forward(reply: FastifyReply, method: 'GET' | 'POST', path: string, body?: object) {
    const url = `${base}${path}`;
    try {
      const res = await fetchImpl(url, {
        method,
        headers: {
          ...(await idToken(url, fetchImpl)),
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(30_000), // preparing a run can take a few seconds
      });
      const text = await res.text();
      reply.code(res.status).header('content-type', 'application/json');
      return text || '{}';
    } catch (err) {
      app.log.warn({ err, url }, 'twin unreachable');
      return reply.code(502).send({ error: 'The twin is not reachable right now' });
    }
  }

  const needsKey = {
    preHandler: async (req: { headers: Record<string, unknown> }, reply: FastifyReply) => {
      if (!hasApiKey(req.headers['x-api-key'] as string | undefined, apiKey)) {
        return reply.code(401).send({ error: 'Demo key missing or wrong' });
      }
    },
  };

  // Browsers ask first ("preflight") before sending JSON or an x-api-key header to another origin.
  app.options('/twin/*', async (_req, reply) => {
    reply.header('access-control-allow-methods', 'GET, POST');
    reply.header('access-control-allow-headers', 'content-type, x-api-key');
    reply.header('access-control-max-age', '600');
    return reply.code(204).send();
  });

  app.get('/twin/scenarios', (_req, reply) => forward(reply, 'GET', '/scenarios'));
  app.get('/twin/scenarios/current', (_req, reply) => forward(reply, 'GET', '/scenarios/current'));

  app.post('/twin/scenarios', { ...needsKey, schema: { body: StartBody } }, (req, reply) =>
    forward(reply, 'POST', '/scenarios', req.body),
  );
  app.post('/twin/faults', { ...needsKey, schema: { body: FaultBody } }, (req, reply) =>
    forward(reply, 'POST', '/faults', req.body),
  );
  app.post('/twin/scenarios/stop', needsKey, (_req, reply) =>
    forward(reply, 'POST', '/scenarios/stop'),
  );
};
