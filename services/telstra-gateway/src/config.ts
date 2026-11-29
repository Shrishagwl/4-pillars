/**
 * All settings come from environment variables so the same image runs locally,
 * in Docker Compose and on Cloud Run (which sets PORT for us).
 */
export type TelstraMode = 'fake' | 'sandbox' | 'real';

/** Telstra's real hosts, from the public docs (see docs/telstra-apis.md). */
export const REAL_TELSTRA = {
  base: 'https://prod.okapi.ogw.evolve.okapi.telstra.com/mobility/products-api',
  location: 'https://prod.okapi.ogw.evolve.okapi.telstra.com/telstradev/v1/sandbox',
};

/**
 * Telstra's sandbox (the one the hackathon uses): every API sits under this base and gives
 * mocked answers for fixed example suburbs. Seen on the TDev Sandbox page, 29 Nov 2026.
 */
export const SANDBOX_TELSTRA = {
  base: 'https://prod.okapi.ogw.evolve.okapi.telstra.com/telstradev/v1/sandbox',
};

/**
 * Where the bearer token comes from. "oauth": client credentials against authUrl.
 * "static": a token generated on the TDev Sandbox page and pasted into Secret Manager, used
 * until the sandbox token URL is known.
 */
export type TokenSource = 'oauth' | 'static';

export interface Config {
  /** "fake" = telstra-fake (default), "sandbox" = Telstra's sandbox, "real" = production. */
  mode: TelstraMode;
  serviceName: string;
  version: string;
  port: number;
  host: string;
  logLevel: string;
  prettyLogs: boolean;
  /** Base for Loss of Connectivity and Network Availability: telstra-fake by default. */
  telstraBaseUrl: string;
  /** Base for Location Verification (Telstra serves it from its sandbox path). */
  locationBaseUrl: string;
  /** OAuth2 token URL. Defaults to Telstra's token path on the base URL's host. */
  authUrl: string;
  clientId: string;
  clientSecret: string;
  tokenSource: TokenSource;
  /** A pasted token (static source). */
  staticToken: string;
  /** A file holding the pasted token, re-read so a new token is picked up without a restart. */
  staticTokenFile: string;
  scopes: string;
  /** "v0" in the OpenAPI file, "v1" on the Getting Started page. */
  locApiVersion: 'v0' | 'v1';
  /** How long a suburb's Network Availability answer is reused. */
  outageCacheMs: number;
  timeoutMs: number;
  /** Attempts per call, including the first. */
  maxAttempts: number;
}

export const SERVICE_NAME = 'telstra-gateway';
const DEFAULT_PORT = 8082;
export const TOKEN_PATH =
  '/og-network-auth-prod/api/realms/network-auth/protocol/openid-connect/token';
const DEFAULT_SCOPES = [
  'iot-naap-network-availability:read',
  'iot-naap-loss-of-connectivity:read',
  'iot-naap-loss-of-connectivity:write',
].join(' ');

function int(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n)) throw new Error(`Expected an integer, got "${value}"`);
  return n;
}

function modeOf(value: string | undefined): TelstraMode {
  return value === 'real' || value === 'sandbox' ? value : 'fake';
}

/** Never print the values, only which ones are missing. */
function needCredentials(mode: TelstraMode, env: NodeJS.ProcessEnv) {
  const missing = ['TELSTRA_CLIENT_ID', 'TELSTRA_CLIENT_SECRET'].filter((k) => !env[k]);
  if (missing.length) {
    throw new Error(`TELSTRA_MODE=${mode} needs ${missing.join(' and ')} (from Secret Manager)`);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const mode = modeOf(env.TELSTRA_MODE);
  // The sandbox hands out tokens from a URL Telstra doesn't publish. Until we have it, a token
  // pasted from the TDev Sandbox page is used instead.
  const tokenSource: TokenSource = mode === 'sandbox' && !env.TELSTRA_AUTH_URL ? 'static' : 'oauth';
  if (mode === 'real' || (mode === 'sandbox' && tokenSource === 'oauth')) {
    needCredentials(mode, env);
  }
  if (tokenSource === 'static' && !env.TELSTRA_ACCESS_TOKEN && !env.TELSTRA_ACCESS_TOKEN_FILE) {
    throw new Error(
      'TELSTRA_MODE=sandbox needs TELSTRA_AUTH_URL with client credentials, or a pasted token in TELSTRA_ACCESS_TOKEN or TELSTRA_ACCESS_TOKEN_FILE',
    );
  }
  const defaultBase =
    mode === 'real'
      ? REAL_TELSTRA.base
      : mode === 'sandbox'
        ? SANDBOX_TELSTRA.base
        : 'http://localhost:8083';
  const telstraBaseUrl = (env.TELSTRA_BASE_URL || defaultBase).replace(/\/$/, '');
  const defaultLocation = mode === 'real' ? REAL_TELSTRA.location : telstraBaseUrl;
  return {
    mode,
    serviceName: SERVICE_NAME,
    version: env.APP_VERSION ?? 'dev',
    port: int(env.PORT, DEFAULT_PORT),
    host: env.HOST ?? '0.0.0.0',
    logLevel: env.LOG_LEVEL ?? 'info',
    prettyLogs: env.LOG_PRETTY === 'true',
    telstraBaseUrl,
    locationBaseUrl: (env.TELSTRA_LOCATION_BASE_URL || defaultLocation).replace(/\/$/, ''),
    authUrl: env.TELSTRA_AUTH_URL || new URL(telstraBaseUrl).origin + TOKEN_PATH,
    // telstra-fake takes any id and secret; real ones come from Secret Manager (#36).
    clientId: env.TELSTRA_CLIENT_ID || 'local',
    clientSecret: env.TELSTRA_CLIENT_SECRET || 'local',
    tokenSource,
    staticToken: env.TELSTRA_ACCESS_TOKEN || '',
    staticTokenFile: env.TELSTRA_ACCESS_TOKEN_FILE || '',
    scopes: env.TELSTRA_SCOPES || DEFAULT_SCOPES,
    locApiVersion: env.TELSTRA_LOC_VERSION === 'v1' ? 'v1' : 'v0',
    outageCacheMs: int(env.OUTAGE_CACHE_MS, 60_000),
    timeoutMs: int(env.TELSTRA_TIMEOUT_MS, 5000),
    maxAttempts: int(env.TELSTRA_MAX_ATTEMPTS, 3),
  };
}
