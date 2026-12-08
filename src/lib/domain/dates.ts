/** Date helpers. All personal dates are plain calendar dates (YYYY-MM-DD) in the user's local time. */

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Today's date in the user's local timezone. */
export function todayLocal(now: Date = new Date()): string {
  return toISODate(now);
}

export function isValidISODate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  const dim = new Date(y, mo, 0).getDate();
  return d <= dim && y >= 1950 && y <= 2100;
}

/**
 * Parse a single date token.
 * Supported: YYMMDD, YYYYMMDD, YYYY-MM-DD, YYYY.MM.DD, YYYY/MM/DD (also with single-digit month/day when separated).
 * YYMMDD is interpreted as 20YY.
 */
export function parseDateToken(token: string): string | null {
  const t = token.trim().replace(/\.$/, '');
  let y: number, m: number, d: number;
  let mt: RegExpExecArray | null;
  if ((mt = /^(\d{2})(\d{2})(\d{2})$/.exec(t))) {
    y = 2000 + Number(mt[1]);
    m = Number(mt[2]);
    d = Number(mt[3]);
  } else if ((mt = /^(\d{4})(\d{2})(\d{2})$/.exec(t))) {
    y = Number(mt[1]);
    m = Number(mt[2]);
    d = Number(mt[3]);
  } else if ((mt = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(t))) {
    y = Number(mt[1]);
    m = Number(mt[2]);
    d = Number(mt[3]);
  } else {
    return null;
  }
  const iso = `${y}-${pad2(m)}-${pad2(d)}`;
  return isValidISODate(iso) ? iso : null;
}

/** Does this token look like it was meant to be a date (used to split names from dates)? */
export function looksLikeDateToken(token: string): boolean {
  return /^\d[\d.\-/]{4,}\d\.?$/.test(token.trim());
}

export function yearOf(iso: string): number {
  return Number(iso.slice(0, 4));
}

export function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

/** 0 = Sunday … 6 = Saturday (calendar date, timezone independent) */
export function weekdayOf(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];

export function formatKoreanDate(iso: string | null | undefined, opts: { withYear?: boolean } = {}): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const withYear = opts.withYear ?? true;
  return withYear ? `${y}. ${m}. ${d}.` : `${m}. ${d}.`;
}

export function formatDotDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 10).replaceAll('-', '.');
}

export function monthsBetweenInclusive(fromISO: string, toISO: string): number {
  const [fy, fm] = fromISO.split('-').map(Number);
  const [ty, tm] = toISO.split('-').map(Number);
  return Math.max(1, (ty - fy) * 12 + (tm - fm) + 1);
}
