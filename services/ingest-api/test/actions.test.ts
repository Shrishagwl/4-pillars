import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';

const url = process.env.TEST_DATABASE_URL;

const ENGINE_HISTORY = {
  incidentId: 'inc-0001',
  openedAt: '2026-11-25T00:05:00+00:00',
  closedAt: null,
  closeReason: null,
  verdicts: [{ at: '2026-11-25T00:06:00+00:00', cause: 'POWER', confidence: 0.9 }],
};

/** A pretend engine that knows inc-0001 and nothing else. */
const engine = (async (input: string | URL) => {
  if (String(input).endsWith('/incidents/inc-0001/history')) return Response.json(ENGINE_HISTORY);
  return new Response(null, { status: 404 });
}) as unknown as typeof fetch;

describe.skipIf(!url)('operator actions', () => {
  let pool: pg.Pool;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const post = (payload: object, key = 'demo-key', id = 'inc-0001') =>
    app.inject({
      method: 'POST',
      url: `/incidents/${id}/actions`,
      headers: { 'x-api-key': key },
      payload,
    });

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query('DROP SCHEMA IF EXISTS ingest CASCADE');
    await migrate(pool);
    app = await buildApp(
      loadConfig({ ADMIN_API_KEY: 'demo-key', ENGINE_URL: 'http://engine.test' }),
      {
        logger: false,
        db: pool,
        fetch: engine,
      },
    );
  });
  beforeEach(() => pool.query('TRUNCATE ingest.actions'));
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('records an action and shows it in the history after the engine verdicts', async () => {
    const res = await post({ action: 'DISPATCH_POWER_CREW', note: 'crew 4' });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      incidentId: 'inc-0001',
      action: 'DISPATCH_POWER_CREW',
      actor: 'operator',
    });
    await post({ action: 'UNDO' });

    const history = await app.inject({ method: 'GET', url: '/incidents/inc-0001/history' });
    expect(history.statusCode).toBe(200);
    const body = history.json();
    expect(body.verdicts).toEqual(ENGINE_HISTORY.verdicts);
    expect(body.actions.map((a: { action: string }) => a.action)).toEqual([
      'DISPATCH_POWER_CREW',
      'UNDO',
    ]);
    expect(body.actions[0].note).toBe('crew 4');
    expect(history.headers['access-control-allow-origin']).toBe('*');
  });

  it('refuses an action without the key and stores nothing', async () => {
    expect((await post({ action: 'DISPATCH_POWER_CREW' }, 'wrong')).statusCode).toBe(401);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM ingest.actions');
    expect(rows[0].n).toBe(0);
  });

  it('refuses an empty action or a strange incident id', async () => {
    expect((await post({ action: '' })).statusCode).toBe(400);
    expect((await post({ action: 'X' }, 'demo-key', 'inc 1;drop')).statusCode).toBe(400);
  });

  it('answers 404 for an incident the engine does not know', async () => {
    const res = await app.inject({ method: 'GET', url: '/incidents/inc-9999/history' });
    expect(res.statusCode).toBe(404);
  });

  it('lets browsers send the key (preflight)', async () => {
    const res = await app.inject({ method: 'OPTIONS', url: '/incidents/inc-0001/actions' });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-headers']).toContain('x-api-key');
  });
});
