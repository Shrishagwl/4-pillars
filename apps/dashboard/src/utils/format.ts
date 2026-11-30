/** Small helpers that turn numbers and dates into the text the design shows. */

const dollarFormat = new Intl.NumberFormat('en-AU', {
  style: 'currency',
  currency: 'AUD',
  maximumFractionDigits: 0,
});

/** 18420 -> "$18,420" */
export function dollars(value: number): string {
  return dollarFormat.format(value);
}

/** 0.92 -> "92%" */
export function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

/**
 * The engine's confidence as people should read it: 0.92 -> "92%", but anything from 0.99 up is
 * "99%+". The engine returns 0.9999999 for clear power cuts, and "100%" reads as overfitting.
 * The data keeps the real number.
 */
export function confidence(value: number): string {
  return value >= 0.99 ? '99%+' : `${Math.round(value * 100)}%`;
}

/** 2000 -> "2,000" */
export function count(value: number): string {
  return value.toLocaleString('en-AU');
}

/**
 * The area the meters cover, from the meter list itself (so a new suburb shows up without a code
 * change): "Coburg", "Coburg and Brunswick", or "Coburg and 3 nearby suburbs" (biggest first).
 */
export function areaName(meters: { suburb: string }[]): string {
  const sizes = new Map<string, number>();
  for (const m of meters) if (m.suburb) sizes.set(m.suburb, (sizes.get(m.suburb) ?? 0) + 1);
  const names = [...sizes.keys()].sort((a, b) => (sizes.get(b) ?? 0) - (sizes.get(a) ?? 0));
  if (names.length === 0) return 'the network';
  if (names.length === 1) return names[0] as string;
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} and ${names.length - 1} nearby suburbs`;
}

/** An ISO date -> "3 min ago" */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ago`;
}

/** An ISO date -> "14:02" in the viewer's time zone */
export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-AU', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** An ISO date -> "22:38:04", for timelines where several things happen in one minute. */
export function clockSeconds(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-AU', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/** An ISO date or Date -> "07:52 AEDT", always in Melbourne time with the zone shown. */
export function clockWithZone(when: string | Date): string {
  return new Date(when).toLocaleTimeString('en-AU', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Australia/Melbourne',
    timeZoneName: 'short',
  });
}

/** Milliseconds -> "2m 40s" */
export function duration(ms: number): string {
  if (ms < 1000) return 'under 1s'; // the engine answers within a fraction of a second
  const totalSeconds = Math.round(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

/** "Meters: 214 silent (M-1, M-2...)" -> { label: "Meters", detail: "214 silent (...)" } */
export function splitEvidence(line: string): { label: string; detail: string } {
  const colon = line.indexOf(':');
  if (colon === -1) return { label: '', detail: line };
  return { label: line.slice(0, colon), detail: line.slice(colon + 1).trim() };
}
