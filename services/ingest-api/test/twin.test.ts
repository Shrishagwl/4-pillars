import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

/** A pretend twin that records what it was asked and answers like the real one. */
function fakeTwin(up = true) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    if (!up) throw new Error('connect ECONNREFUSED');
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ url, method: init.method ?? 'GET', body });
    if (url.endsWith('/scenarios') && init.method !== 'POST') {
      return Response.json({ scenarios: ['network-outage', 'power-outage'] });
    }
    return Response.json({ state: 'preparing', scenario: 'live-power' }, { status: 202 });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

const KEY = 'demo-key-123';

async function appWith(twin: ReturnType<typeof fakeTwin>, adminKey = KEY) {
  return buildApp(loadConfig({ TWIN_URL: 'http://twin:8085', ADMIN_API_KEY: adminKey }), {
    logger: false,
    fetch: twin.fetchImpl,
  });
}

describe('scenario controls through ingest-api', () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;
  afterEach(() => app?.close());

  it('lists scenarios without a key, and browsers may read the answer', async () => {
    app = await appWith(fakeTwin());
    const res = await app.inject({ method: 'GET', url: '/twin/scenarios' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.json().scenarios).toContain('power-outage');
  });

  it('injecting a fault needs the key, then is passed on to the twin as is', async () => {
    const twin = fakeTwin();
    app = await appWith(twin);
    const body = { kind: 'power', seed: 3 };

    const noKey = await app.inject({ method: 'POST', url: '/twin/faults', payload: body });
    expect(noKey.statusCode).toBe(401);
    expect(noKey.headers['access-control-allow-origin']).toBe('*');
    expect(twin.calls).toHaveLength(0);

    const ok = await app.inject({
      method: 'POST',
      url: '/twin/faults',
      payload: body,
      headers: { 'x-api-key': KEY },
    });
    expect(ok.statusCode).toBe(202);
    expect(ok.json().state).toBe('preparing');
    expect(twin.calls).toEqual([{ url: 'http://twin:8085/faults', method: 'POST', body }]);
  });

  it('only accepts scenario files by name, not a whole scenario', async () => {
    const twin = fakeTwin();
    app = await appWith(twin);
    const res = await app.inject({
      method: 'POST',
      url: '/twin/scenarios',
      payload: { scenario: { name: 'evil', faults: [] } },
      headers: { 'x-api-key': KEY },
    });
    expect(res.statusCode).toBe(400);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(twin.calls).toHaveLength(0);
  });

  it('answers the browser preflight for JSON and the key header', async () => {
    app = await appWith(fakeTwin());
    const res = await app.inject({ method: 'OPTIONS', url: '/twin/faults' });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-headers']).toContain('x-api-key');
  });

  it('says 502 when the twin is down', async () => {
    app = await appWith(fakeTwin(false));
    const res = await app.inject({ method: 'GET', url: '/twin/scenarios/current' });
    expect(res.statusCode).toBe(502);
  });

  it('has no /twin routes when TWIN_URL is not set', async () => {
    app = await buildApp(loadConfig({}), { logger: false });
    expect((await app.inject({ method: 'GET', url: '/twin/scenarios' })).statusCode).toBe(404);
  });
});
