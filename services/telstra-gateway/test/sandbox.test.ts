import { fromTelstraTimestamp } from '@4p/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const SANDBOX = 'https://prod.okapi.ogw.evolve.okapi.telstra.com/telstradev/v1/sandbox';
const QUERY = '/v1/network-availability?suburb=Footscray&state=VIC&postcode=3011';
const NO_OUTAGES = { past: [], current: [], near_future: [], far_future: [] };

/** Pretend Telstra sandbox: answers 401 to any token in `rejected`, 200 otherwise. */
function fakeSandbox(rejected: string[] = []) {
  const seen: Array<{ url: string; auth?: string; body?: string }> = [];
  const fetchImpl = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = (init.headers ?? {}) as Record<string, string>;
    seen.push({ url, auth: headers.authorization, body: init.body?.toString() });
    if (url.endsWith('/oauth/token')) {
      return Response.json({ access_token: 'from-oauth', expires_in: 3600 });
    }
    const token = (headers.authorization ?? '').replace('Bearer ', '');
    if (rejected.includes(token)) return new Response(null, { status: 401 });
    return Response.json(NO_OUTAGES);
  }) as typeof fetch;
  return { fetchImpl, seen };
}

describe('sandbox mode', () => {
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;
  afterEach(() => app?.close());

  it('points every API at the sandbox and uses a pasted token when there is no token URL', () => {
    const config = loadConfig({ TELSTRA_MODE: 'sandbox', TELSTRA_ACCESS_TOKEN: 'pasted' });
    expect(config.mode).toBe('sandbox');
    expect(config.telstraBaseUrl).toBe(SANDBOX);
    expect(config.locationBaseUrl).toBe(SANDBOX);
    expect(config.tokenSource).toBe('static');
  });

  it('fetches tokens itself once the sandbox token URL is set', () => {
    const config = loadConfig({
      TELSTRA_MODE: 'sandbox',
      TELSTRA_AUTH_URL: `${SANDBOX}/oauth/token`,
      TELSTRA_CLIENT_ID: 'id',
      TELSTRA_CLIENT_SECRET: 'secret',
    });
    expect(config.tokenSource).toBe('oauth');
    expect(config.authUrl).toBe(`${SANDBOX}/oauth/token`);
  });

  it('says what is missing without printing any value', () => {
    expect(() => loadConfig({ TELSTRA_MODE: 'sandbox' })).toThrow(/TELSTRA_ACCESS_TOKEN_FILE/);
    expect(() =>
      loadConfig({ TELSTRA_MODE: 'sandbox', TELSTRA_AUTH_URL: 'https://x/token' }),
    ).toThrow('TELSTRA_MODE=sandbox needs TELSTRA_CLIENT_ID and TELSTRA_CLIENT_SECRET');
  });

  it('sends the pasted token to the sandbox URL and never calls a token endpoint', async () => {
    const t = fakeSandbox();
    app = await buildApp(loadConfig({ TELSTRA_MODE: 'sandbox', TELSTRA_ACCESS_TOKEN: 'pasted' }), {
      logger: false,
      fetch: t.fetchImpl,
      sleep: async () => {},
    });
    const res = await app.inject({ method: 'GET', url: QUERY });
    expect(res.statusCode).toBe(200);
    expect(t.seen).toHaveLength(1);
    expect(t.seen[0]?.url).toBe(
      `${SANDBOX}/network-availability/v1/status?suburb=Footscray&state=VIC&postcode=3011`,
    );
    expect(t.seen[0]?.auth).toBe('Bearer pasted');
  });

  it('picks up a newly pasted token from the file after a 401', async () => {
    const t = fakeSandbox(['old-token']);
    let file = 'old-token\n';
    app = await buildApp(
      loadConfig({ TELSTRA_MODE: 'sandbox', TELSTRA_ACCESS_TOKEN_FILE: '/secrets/token' }),
      {
        logger: false,
        fetch: t.fetchImpl,
        sleep: async () => {},
        readText: async () => file,
      },
    );
    // Someone pastes a fresh token while the old one is still cached.
    expect((await app.inject({ method: 'GET', url: QUERY })).statusCode).toBe(401);
    file = 'new-token\n';
    const res = await app.inject({
      method: 'GET',
      url: '/v1/network-availability?suburb=Bondi&state=NSW&postcode=2026',
    });
    expect(res.statusCode).toBe(200);
    expect(t.seen.at(-1)?.auth).toBe('Bearer new-token');
  });

  it('uses client credentials against the sandbox token URL when it is set', async () => {
    const t = fakeSandbox();
    app = await buildApp(
      loadConfig({
        TELSTRA_MODE: 'sandbox',
        TELSTRA_AUTH_URL: `${SANDBOX}/oauth/token`,
        TELSTRA_CLIENT_ID: 'id',
        TELSTRA_CLIENT_SECRET: 'secret',
      }),
      { logger: false, fetch: t.fetchImpl, sleep: async () => {} },
    );
    expect((await app.inject({ method: 'GET', url: QUERY })).statusCode).toBe(200);
    expect(t.seen[0]?.url).toBe(`${SANDBOX}/oauth/token`);
    expect(t.seen[0]?.body).toContain('grant_type=client_credentials');
    expect(t.seen[1]?.auth).toBe('Bearer from-oauth');
  });

  it("reads each state's time zone, like the sandbox sends for Bondi", () => {
    // Sydney summer is UTC+11, Adelaide +10:30, Brisbane (no daylight saving) +10, Perth +8.
    expect(fromTelstraTimestamp('2026-11-29 15:24:13 Australia/Sydney')?.toISOString()).toBe(
      '2026-11-29T04:24:13.000Z',
    );
    expect(fromTelstraTimestamp('2026-11-29 15:24:13 Australia/Adelaide')?.toISOString()).toBe(
      '2026-11-29T04:54:13.000Z',
    );
    expect(fromTelstraTimestamp('2026-11-29 15:24:13 Australia/Brisbane')?.toISOString()).toBe(
      '2026-11-29T05:24:13.000Z',
    );
    expect(fromTelstraTimestamp('2026-11-29 15:24:13 Australia/Perth')?.toISOString()).toBe(
      '2026-11-29T07:24:13.000Z',
    );
    expect(fromTelstraTimestamp('2026-11-29 15:24:13 Australia/Nowhere')).toBeNull();
    expect(fromTelstraTimestamp('2026-11-29T15:24:13Z')).toBeNull();
  });

  it('gives UTC start and end for an outage outside Victoria', async () => {
    const outage = {
      state: 'NSW',
      suburb: 'Bondi',
      postcode: '2026',
      start_timestamp: '2026-11-29 15:24:13 Australia/Sydney',
      end_timestamp: '2026-11-29 18:45:22 Australia/Sydney',
      root_cause: 'Telstra Network (Hardware/Software/Config)',
      duration: 12068,
      description: 'x',
      is_planned: false,
      technology: '5G',
    };
    const fetchImpl = (async () =>
      Response.json({ ...NO_OUTAGES, current: [outage] })) as unknown as typeof fetch;
    app = await buildApp(loadConfig({ TELSTRA_MODE: 'sandbox', TELSTRA_ACCESS_TOKEN: 'pasted' }), {
      logger: false,
      fetch: fetchImpl,
      sleep: async () => {},
    });
    const res = await app.inject({
      method: 'GET',
      url: '/v1/network-availability?suburb=Bondi&state=NSW&postcode=2026',
    });
    const current = res.json().outages.current[0];
    expect(current.start).toBe('2026-11-29T04:24:13.000Z');
    expect(current.end).toBe('2026-11-29T07:45:22.000Z');
  });
});
