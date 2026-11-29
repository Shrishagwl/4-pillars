import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { LOC_CALLBACK_PATH } from '../src/routes/loc-callback.js';

const url = process.env.TEST_DATABASE_URL;

const callback = (msisdn: string, reason: number, eventTime: string) => ({
  subscriptionId: 'sub-1',
  monitoringEventReports: [
    { monitoringType: 'LOSS_OF_CONNECTIVITY', msisdn, lossOfConnectReason: reason, eventTime },
  ],
});

describe.skipIf(!url)('ingest-api with a database', () => {
  let pool: pg.Pool;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query('DROP SCHEMA IF EXISTS ingest CASCADE');
    await migrate(pool);
    app = await buildApp(loadConfig({}), { logger: false, db: pool });
  });
  beforeEach(() => pool.query('TRUNCATE ingest.loc_events, ingest.meters'));
  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('a dropped database connection is logged, not a crash', async () => {
    // Postgres restarting ends idle connections; pg emits 'error' on the pool. With no listener
    // that throws and kills the process.
    expect(() => pool.emit('error', new Error('terminating connection'))).not.toThrow();
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
  });

  it('stores a LoC callback and answers 202', async () => {
    const res = await app.inject({
      method: 'POST',
      url: LOC_CALLBACK_PATH,
      payload: callback('61412000001', 0, '2028-01-31T00:15:00+08:00'), // the docs' example time
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ accepted: 1, duplicates: 0 });
    const { rows } = await pool.query(
      'SELECT msisdn, reason_code, event_time FROM ingest.loc_events',
    );
    expect(rows).toEqual([
      { msisdn: '61412000001', reason_code: 0, event_time: new Date('2028-01-30T16:15:00Z') },
    ]);
  });

  it('stores a repeated report only once', async () => {
    const body = callback('61412000001', 7, '2026-11-25T00:05:00Z');
    await app.inject({ method: 'POST', url: LOC_CALLBACK_PATH, payload: body });
    const again = await app.inject({ method: 'POST', url: LOC_CALLBACK_PATH, payload: body });
    expect(again.json()).toEqual({ accepted: 0, duplicates: 1 });
    expect((await pool.query('SELECT count(*)::int AS n FROM ingest.loc_events')).rows[0].n).toBe(
      1,
    );
  });

  it('answers 400 and stores nothing for a bad payload', async () => {
    const res = await app.inject({
      method: 'POST',
      url: LOC_CALLBACK_PATH,
      payload: callback('61412000001', 12, '2026-11-25T00:05:00Z'),
    });
    expect(res.statusCode).toBe(400);
    expect((await pool.query('SELECT count(*)::int AS n FROM ingest.loc_events')).rows[0].n).toBe(
      0,
    );
  });

  it('registers meters and lists them, updating on a second PUT', async () => {
    const meter = {
      meterId: 'M-0001',
      msisdn: '61412000001',
      transformerId: 'T-01',
      suburb: 'Coburg',
      postcode: '3058',
      lat: -37.745,
      lon: 144.962,
    };
    const put = (meters: unknown[]) =>
      app.inject({ method: 'PUT', url: '/meters', payload: { meters } });
    expect((await put([meter])).json()).toEqual({ saved: 1 });
    await put([{ ...meter, transformerId: 'T-02' }]);
    const list = (await app.inject({ method: 'GET', url: '/meters' })).json();
    expect(list.meters).toEqual([{ ...meter, transformerId: 'T-02', state: 'VIC' }]);
    expect((await put([{ ...meter, msisdn: '0412' }])).statusCode).toBe(400);
  });

  it("gives each meter's drop times and reason codes, for the drop-off pattern", async () => {
    const meter = (n: number) => ({
      meterId: `M-000${n}`,
      msisdn: `6141200000${n}`,
      transformerId: 'T-01',
      suburb: 'Coburg',
      postcode: '3058',
    });
    await app.inject({ method: 'PUT', url: '/meters', payload: { meters: [meter(1), meter(2)] } });
    const now = Date.now();
    const at = (s: number) => new Date(now - s * 1000).toISOString();
    for (const [msisdn, code, s] of [
      ['61412000001', 6, 30], // last gasp
      ['61412000002', 7, 20], // detection timeout
    ] as const) {
      await app.inject({
        method: 'POST',
        url: LOC_CALLBACK_PATH,
        payload: callback(msisdn, code, at(s)),
      });
    }
    const get = (q: string) => app.inject({ method: 'GET', url: `/meters/events?${q}` });

    const res = await get(`ids=M-0001,M-0002&since=${encodeURIComponent(at(60))}`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(
      res
        .json()
        .events.map((e: { meterId: string; reasonGroup: string }) => [e.meterId, e.reasonGroup]),
    ).toEqual([
      ['M-0001', 'DETACHED'],
      ['M-0002', 'DETECTION_TIMEOUT'],
    ]);
    // Only the meters asked for.
    const one = (await get(`ids=M-0002&since=${encodeURIComponent(at(60))}`)).json();
    expect(one.events.map((e: { meterId: string }) => e.meterId)).toEqual(['M-0002']);
    // Bad input is refused, and so is a window longer than 6 hours.
    expect((await get('ids=M-0001;DROP&since=2026-11-30T00:00:00Z')).statusCode).toBe(400);
    expect((await get(`ids=M-0001&since=${encodeURIComponent(at(7 * 3600))}`)).statusCode).toBe(
      400,
    );
  });

  it('asks for the API key on writes when one is configured', async () => {
    const locked = await buildApp(loadConfig({ ADMIN_API_KEY: 'k3y' }), {
      logger: false,
      db: pool,
    });
    const put = (headers: Record<string, string>) =>
      locked.inject({ method: 'PUT', url: '/meters', headers, payload: { meters: [] } });
    expect((await put({})).statusCode).toBe(401);
    expect((await put({ 'x-api-key': 'wrong' })).statusCode).toBe(401);
    expect((await put({ 'x-api-key': 'k3y' })).statusCode).toBe(200);
    expect((await locked.inject({ method: 'GET', url: '/meters' })).statusCode).toBe(200);
    await locked.close();
  });
});
