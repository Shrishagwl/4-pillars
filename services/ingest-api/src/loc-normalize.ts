import { LOC_REASON_NAMES, type MonitoringEventReport } from '@4p/contracts';

/**
 * Telstra's LoC docs show one payload shape, but the v0 OpenAPI file and the v1 Getting Started
 * page don't agree on everything, and the sandbox is a mock. So we take what the docs show and
 * the small variations around it, and turn every report into the one shape the store and the
 * engine use:
 *
 *  - msisdn: "61412345678", "+61412345678", "0412345678" or with spaces -> "61412345678"
 *  - eventTime: ISO 8601 with Z or an offset (+08:00, +0800), with or without milliseconds;
 *    no offset is read as UTC; a number is read as Unix seconds or milliseconds -> ISO in UTC
 *  - lossOfConnectReason: 0-8 as a number, "7", or the name ("UE_DETACHED_MME",
 *    "DEREGISTERED (AMF)", "DEREGISTERED_AMF") -> 0-8
 *  - monitoringEventReports: any number of reports in one call, for one or many SIMs
 */

export interface NormalizeError {
  index: number;
  field: string;
  value: unknown;
  issue: string;
}

export type NormalizeResult =
  | { ok: true; reports: MonitoringEventReport[] }
  | { ok: false; errors: NormalizeError[] };

/** Australian mobile numbers in E.164 without the plus. */
const AU_MOBILE = /^61[0-9]{9}$/;

export function normalizeMsisdn(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  let digits = String(value).replace(/[\s\-()]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (!/^[0-9]+$/.test(digits)) return null;
  if (/^0[0-9]{9}$/.test(digits)) digits = `61${digits.slice(1)}`; // 04xx xxx xxx
  if (AU_MOBILE.test(digits)) return digits;
  // Not Australian: keep any E.164 number (8-15 digits) so we can still log and store it.
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

// ISO 8601 date-time: date, T or space, time, optional fraction, optional Z or offset.
const ISO_DATE_TIME =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}(?::?\d{2})?)?$/i;

export function normalizeEventTime(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // Below 1e11 it can only be seconds (1e11 s is the year 5138).
    const ms = value < 1e11 ? value * 1000 : value;
    const parsed = new Date(ms);
    return Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() > 9999
      ? null
      : parsed.toISOString();
  }
  if (typeof value !== 'string') return null;
  const m = ISO_DATE_TIME.exec(value.trim());
  if (!m) return null;
  const [, date = '', time = '', zone] = m;
  // Date silently rolls February 30 and 24:00 into another day. Reject these before parsing.
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const [hour = 24, minute = 60, second = 0] = time
    .split(':')
    .map((part) => Number.parseInt(part, 10));
  if (day < 1 || day > (days[month - 1] ?? 0) || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  let offset = 'Z';
  if (zone && zone.toUpperCase() !== 'Z') {
    const sign = zone[0];
    const rest = zone.slice(1).replace(':', '');
    offset = `${sign}${rest.slice(0, 2)}:${rest.slice(2, 4) || '00'}`;
  }
  const parsed = new Date(`${date}T${time.length === 5 ? `${time}:00` : time}${offset}`);
  return Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() < 0 ||
    parsed.getUTCFullYear() > 9999
    ? null
    : parsed.toISOString();
}

/** "DEREGISTERED (AMF)", "DEREGISTERED_AMF" and "deregistered amf" all become DEREGISTERED_AMF. */
function reasonKey(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

const REASON_BY_NAME = new Map(
  Object.entries(LOC_REASON_NAMES).map(([code, name]) => [reasonKey(name), Number(code)]),
);

export function normalizeReason(value: unknown): number | null {
  let code: number | undefined;
  if (typeof value === 'number') code = value;
  else if (typeof value === 'string' && /^\s*\d+\s*$/.test(value)) code = Number(value);
  else if (typeof value === 'string') code = REASON_BY_NAME.get(reasonKey(value));
  return code !== undefined && Number.isInteger(code) && code >= 0 && code <= 8 ? code : null;
}

export function normalizeReports(reports: unknown[]): NormalizeResult {
  const out: MonitoringEventReport[] = [];
  const errors: NormalizeError[] = [];
  reports.forEach((raw, index) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      errors.push({ index, field: 'monitoringEventReports', value: raw, issue: 'not an object' });
      return;
    }
    const r = raw as Record<string, unknown>;
    const msisdn = normalizeMsisdn(r.msisdn);
    const eventTime = normalizeEventTime(r.eventTime);
    const reason = normalizeReason(r.lossOfConnectReason);
    if (msisdn === null) {
      errors.push({ index, field: 'msisdn', value: r.msisdn, issue: 'not a phone number' });
    }
    if (eventTime === null) {
      errors.push({ index, field: 'eventTime', value: r.eventTime, issue: 'not a date-time' });
    }
    if (reason === null) {
      errors.push({
        index,
        field: 'lossOfConnectReason',
        value: r.lossOfConnectReason,
        issue: 'not a reason code 0-8',
      });
    }
    if (msisdn === null || eventTime === null || reason === null) return;
    out.push({
      ...r,
      monitoringType:
        typeof r.monitoringType === 'string' ? r.monitoringType : 'LOSS_OF_CONNECTIVITY',
      msisdn,
      lossOfConnectReason: reason,
      eventTime,
    });
  });
  return errors.length ? { ok: false, errors } : { ok: true, reports: out };
}
