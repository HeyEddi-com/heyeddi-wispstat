import { getLocalDate } from './utils';
/**
 * Calendar-date helpers. Day strings are YYYY-MM-DD.
 */

export function shiftDate(day: string, deltaDays: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(year!, (month! - 1), date! + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function daysInclusive(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Math.round((end - start) / 86400000) + 1;
}

export function previousRange(from: string, to: string): { from: string; to: string } {
  const span = daysInclusive(from, to);
  const prevTo = shiftDate(from, -1);
  return { from: shiftDate(prevTo, -(span - 1)), to: prevTo };
}

export function isDay(value: string | undefined): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** First UTC instant (hour resolution) whose site-local date is after `day`. */
export function localDayEndSec(day: string, tz: string): number {
  // Approximate: noon UTC on day+1 adjusted via locale format; use epoch of next local midnight
  const [ys, ms, ds] = day.split('-');
  const y = Number(ys);
  const m = Number(ms);
  const d = Number(ds);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return Math.floor(Date.now() / 1000) + 86400;
  }
  // Iterate hours to find first UTC instant whose local date is day+1
  const start = Date.UTC(y, m - 1, d, 0, 0, 0) / 1000;
  for (let t = start; t < start + 48 * 3600; t += 3600) {
    const local = getLocalDate(t, tz);
    if (local > day) return t;
  }
  return start + 24 * 3600;
}
