import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

/** A pretend twin: a scenario list, a current status, and a record of what it was asked. */
function fakeTwin(current: Record<string, unknown> = { state: 'idle' }, up = true) {
  const calls: { path: string; method: string; body: unknown; headers: Record<string, string> }[] =
    [];
  const fetchImpl = (async (url: string, init: RequestInit = {}) => {
    if (!up) throw new Error('connect ECONNREFUSED');
    const path = new URL(url).pathname;
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ path, method, body, headers: (init.headers ?? {}) as Record<string, string> });
    if (path === '/scenarios' && method === 'GET') {
      return Response.json({ scenarios: ['power-outage', 'storm-night'] });
    }
    if (path === '/scenarios/current') return Response.json(current);
    if (path === '/scenarios/stop') return Response.json({ state: 'stopped' });
    return Response.json(
      { state: 'preparing', scenario: body?.name, seed: body?.seed },
      { status: 202 },
    );
  }) as unknown as typeof fetch;
  return { calls, fetchImpl, posts: () => calls.filter((c) => c.method === 'POST') };
}

async function appWith(twin: ReturnType<typeof fakeTwin>) {
  const app = await buildApp(
    loadConfig({ TWIN_URL: 'http://twin:8085', ADMIN_API_KEY: 'secret-admin-key' }),
    { logger: false, fetch: twin.fetchImpl },
  );
  return app;
}

function startedAgo(seconds: number) {
  return new Date(Date.now() - seconds * 1000).toISOString();
}

describe('keyless demo scenarios', () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;
  afterEach(() => app?.close());

  it('starts a scenario with no key, always on seed 1, and browsers may read the answer', async () => {
    const twin = fakeTwin();
    app = await appWith(twin);
    const res = await app.inject({
      method: 'POST',
      url: '/demo/scenarios',
      payload: { name: 'storm-night' },
    });
    expect(res.statusCode).toBe(202);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(twin.posts()).toEqual([
      expect.objectContaining({ path: '/scenarios', body: { name: 'storm-night', seed: 1 } }),
    ]);
  });

  it('never sends the admin key to the twin', async () => {
    const twin = fakeTwin();
    app = await appWith(twin);
    await app.inject({ method: 'POST', url: '/demo/scenarios', payload: { name: 'power-outage' } });
    for (const call of twin.calls) {
      expect(JSON.stringify(call)).not.toContain('secret-admin-key');
    }
  });

  it('refuses names the twin does not have, without starting anything', async () => {
    const twin = fakeTwin();
    app = await appWith(twin);
    const res = await app.inject({
      method: 'POST',
      url: '/demo/scenarios',
      payload: { name: 'made-up' },
    });
    expect(res.statusCode).toBe(404);
    expect(twin.posts()).toHaveLength(0);
  });

  it('refuses bad names and whole scenarios, and ignores a sent seed', async () => {
    const twin = fakeTwin();
    app = await appWith(twin);
    for (const payload of [{ scenario: { faults: [] } }, { name: '../etc/passwd' }]) {
      const res = await app.inject({ method: 'POST', url: '/demo/scenarios', payload });
      expect(res.statusCode).toBe(400);
    }
    expect(twin.posts()).toHaveLength(0);

    const seeded = await app.inject({
      method: 'POST',
      url: '/demo/scenarios',
      payload: { name: 'storm-night', seed: 7 },
    });
    expect(seeded.statusCode).toBe(202);
    expect(twin.posts()[0]?.body).toEqual({ name: 'storm-night', seed: 1 });
  });

  it('leaves a run that started under a minute ago alone and says when to try again', async () => {
    const twin = fakeTwin({
      state: 'playing',
      scenario: 'power-outage',
      started_at: startedAgo(20),
    });
    app = await appWith(twin);
    const res = await app.inject({
      method: 'POST',
      url: '/demo/scenarios',
      payload: { name: 'storm-night' },
    });
    expect(res.statusCode).toBe(409);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(30);
    expect(res.json().error).toContain('power-outage');
    expect(twin.posts()).toHaveLength(0);

    const stop = await app.inject({ method: 'POST', url: '/demo/scenarios/stop' });
    expect(stop.statusCode).toBe(409);
    expect(twin.posts()).toHaveLength(0);
  });

  it('replaces an older run: stops it, then starts the new one', async () => {
    const twin = fakeTwin({
      state: 'playing',
      scenario: 'power-outage',
      started_at: startedAgo(90),
    });
    app = await appWith(twin);
    const res = await app.inject({
      method: 'POST',
      url: '/demo/scenarios',
      payload: { name: 'storm-night' },
    });
    expect(res.statusCode).toBe(202);
    expect(twin.posts().map((c) => c.path)).toEqual(['/scenarios/stop', '/scenarios']);
  });

  it('stops an older run with no key', async () => {
    const twin = fakeTwin({
      state: 'playing',
      scenario: 'storm-night',
      started_at: startedAgo(300),
    });
    app = await appWith(twin);
    const res = await app.inject({ method: 'POST', url: '/demo/scenarios/stop' });
    expect(res.statusCode).toBe(200);
    expect(res.json().state).toBe('stopped');
  });

  it('says the twin is unreachable instead of crashing', async () => {
    app = await appWith(fakeTwin({}, false));
    const res = await app.inject({
      method: 'POST',
      url: '/demo/scenarios',
      payload: { name: 'storm-night' },
    });
    expect(res.statusCode).toBe(502);
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });

  it('still needs the admin key to inject a fault', async () => {
    const twin = fakeTwin();
    app = await appWith(twin);
    const res = await app.inject({
      method: 'POST',
      url: '/twin/faults',
      payload: { kind: 'power' },
    });
    expect(res.statusCode).toBe(401);
  });
});
