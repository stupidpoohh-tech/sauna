/**
 * Parsing of legacy visit notes ("장소명 YYMMDD YYMMDD …") and CSV files into a reviewable
 * import plan. Nothing here talks to the database; the result is shown in a preview and then
 * turned into an idempotent payload for the `import_records` RPC.
 */
import { looksLikeDateToken, parseDateToken } from './dates';
import { normalizeName } from './normalize';
import type { ImportPayloadPlace } from '../types';

export interface ParsedVisit {
  date: string;
  line: number;
  rating?: number | null;
  amount?: number | null;
  memo?: string | null;
}

export interface ParsedPlace {
  key: string; // normalized name
  name: string;
  lines: number[];
  visits: ParsedVisit[]; // completed (date <= today), in input order
  planned: ParsedVisit[]; // date > today
}

export interface InvalidToken {
  line: number;
  token: string;
  name: string;
}

export interface ParseResult {
  format: 'text' | 'csv';
  places: ParsedPlace[];
  invalid: InvalidToken[];
  ignoredLines: { line: number; text: string }[];
}

function addPlace(map: Map<string, ParsedPlace>, name: string, line: number): ParsedPlace {
  const key = normalizeName(name);
  let p = map.get(key);
  if (!p) {
    p = { key, name: name.trim(), lines: [], visits: [], planned: [] };
    map.set(key, p);
  }
  if (!p.lines.includes(line)) p.lines.push(line);
  return p;
}

/** Plain text: one place per line, name followed by whitespace/comma separated dates. */
export function parseVisitText(text: string, today: string): ParseResult {
  const map = new Map<string, ParsedPlace>();
  const invalid: InvalidToken[] = [];
  const ignoredLines: ParseResult['ignoredLines'] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');

  lines.forEach((raw, i) => {
    const lineNo = i + 1;
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const tokens = line.split(/[\s,]+/).filter(Boolean);
    const firstDateIdx = tokens.findIndex((t) => looksLikeDateToken(t));
    const nameTokens = firstDateIdx === -1 ? tokens : tokens.slice(0, firstDateIdx);
    const dateTokens = firstDateIdx === -1 ? [] : tokens.slice(firstDateIdx);
    const name = nameTokens.join(' ').trim();
    if (!name) {
      ignoredLines.push({ line: lineNo, text: line });
      return;
    }
    const place = addPlace(map, name, lineNo);
    for (const tok of dateTokens) {
      const iso = parseDateToken(tok);
      if (!iso) {
        invalid.push({ line: lineNo, token: tok, name });
        continue;
      }
      (iso > today ? place.planned : place.visits).push({ date: iso, line: lineNo });
    }
  });

  return { format: 'text', places: [...map.values()], invalid, ignoredLines };
}

/** Minimal RFC4180 CSV parser (quoted fields, escaped quotes, CRLF). */
export function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

const HEADER_ALIASES: Record<string, string[]> = {
  name: ['name', 'place', 'place_name', 'sauna', '장소', '장소명', '이름', '사우나'],
  date: ['date', 'visit_date', 'planned_date', '날짜', '방문일', '방문날짜'],
  status: ['status', 'type', '상태', '구분'],
  rating: ['rating', '만족도', '평점'],
  amount: ['amount', 'price', '금액', '결제금액', '지출'],
  memo: ['memo', 'note', '메모'],
};

/**
 * CSV: either with a header (see HEADER_ALIASES) or headerless "name,date[,date…]".
 * A status column with planned/예정 forces a planned entry.
 */
export function parseVisitCSV(text: string, today: string): ParseResult {
  const rows = parseCSV(text);
  const map = new Map<string, ParsedPlace>();
  const invalid: InvalidToken[] = [];
  const ignoredLines: ParseResult['ignoredLines'] = [];
  if (rows.length === 0) return { format: 'csv', places: [], invalid, ignoredLines };

  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col: Record<string, number> = {};
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    const idx = header.findIndex((h) => aliases.includes(h));
    if (idx >= 0) col[key] = idx;
  }
  const hasHeader = col.name !== undefined && col.date !== undefined;
  const body = hasHeader ? rows.slice(1) : rows;
  const offset = hasHeader ? 2 : 1;

  body.forEach((r, i) => {
    const lineNo = i + offset;
    if (!hasHeader) {
      const [name, ...dates] = r.map((f) => f.trim());
      if (!name) {
        ignoredLines.push({ line: lineNo, text: r.join(',') });
        return;
      }
      const place = addPlace(map, name, lineNo);
      for (const tok of dates.filter(Boolean)) {
        const iso = parseDateToken(tok);
        if (!iso) invalid.push({ line: lineNo, token: tok, name });
        else (iso > today ? place.planned : place.visits).push({ date: iso, line: lineNo });
      }
      return;
    }
    const name = (r[col.name] ?? '').trim();
    if (!name) {
      ignoredLines.push({ line: lineNo, text: r.join(',') });
      return;
    }
    const place = addPlace(map, name, lineNo);
    const tok = (r[col.date] ?? '').trim();
    if (!tok) return; // place without dates (방문일 미확인)
    const iso = parseDateToken(tok);
    if (!iso) {
      invalid.push({ line: lineNo, token: tok, name });
      return;
    }
    const status = col.status !== undefined ? (r[col.status] ?? '').trim().toLowerCase() : '';
    const isPlanned = iso > today || ['planned', 'plan', 'wishlist', '예정', '방문예정'].includes(status);
    const ratingRaw = col.rating !== undefined ? Number((r[col.rating] ?? '').trim()) : NaN;
    const amountRaw = col.amount !== undefined ? Number((r[col.amount] ?? '').replace(/[^\d]/g, '')) : NaN;
    const memo = col.memo !== undefined ? (r[col.memo] ?? '').trim() : '';
    const entry: ParsedVisit = {
      date: iso,
      line: lineNo,
      rating: Number.isInteger(ratingRaw) && ratingRaw >= 1 && ratingRaw <= 5 ? ratingRaw : null,
      amount: (r[col.amount ?? -1] ?? '').trim() !== '' && Number.isFinite(amountRaw) ? amountRaw : null,
      memo: memo || null,
    };
    (isPlanned ? place.planned : place.visits).push(entry);
  });

  return { format: 'csv', places: [...map.values()], invalid, ignoredLines };
}

export function parseImportInput(text: string, today: string, hint: 'auto' | 'text' | 'csv' = 'auto'): ParseResult {
  const looksCsv =
    hint === 'csv' ||
    (hint === 'auto' && /^[^\n]*,[^\n]*\n?/.test(text) && /(date|날짜|방문일|place|장소)/i.test(text.split('\n')[0] ?? ''));
  return looksCsv ? parseVisitCSV(text, today) : parseVisitText(text, today);
}

// ---------------------------------------------------------------------------
// Analysis against existing data
// ---------------------------------------------------------------------------

export interface ExistingPlaceInfo {
  userPlaceId: string;
  name: string;
  visitDates: string[];
  hasActiveWishlist: boolean;
  locationConfirmed: boolean;
}

export interface DuplicateFlag {
  placeKey: string;
  name: string;
  date: string;
  kind: 'repeat_in_input' | 'exists_already';
  count: number;
}

export interface ImportAnalysis {
  placeCount: number;
  visitCount: number;
  plannedCount: number;
  datelessPlaces: string[];
  invalid: InvalidToken[];
  duplicates: DuplicateFlag[];
  matchedPlaces: Record<string, ExistingPlaceInfo>; // key → existing place
  needsLocation: string[]; // names whose location isn't confirmed yet
  yearCounts: Record<string, number>;
}

export function analyzeImport(parsed: ParseResult, existing: ExistingPlaceInfo[]): ImportAnalysis {
  const existingByKey = new Map(existing.map((e) => [normalizeName(e.name), e]));
  const duplicates: DuplicateFlag[] = [];
  const matchedPlaces: Record<string, ExistingPlaceInfo> = {};
  const needsLocation: string[] = [];
  const yearCounts: Record<string, number> = {};
  let visitCount = 0;
  let plannedCount = 0;

  for (const p of parsed.places) {
    const match = existingByKey.get(p.key);
    if (match) matchedPlaces[p.key] = match;
    if (!match || !match.locationConfirmed) needsLocation.push(p.name);

    const counts = new Map<string, number>();
    for (const v of p.visits) {
      counts.set(v.date, (counts.get(v.date) ?? 0) + 1);
      visitCount++;
      const y = v.date.slice(0, 4);
      yearCounts[y] = (yearCounts[y] ?? 0) + 1;
    }
    plannedCount += p.planned.length;
    for (const [date, count] of counts) {
      if (count > 1) duplicates.push({ placeKey: p.key, name: p.name, date, kind: 'repeat_in_input', count });
      const existingCount = match?.visitDates.filter((d) => d === date).length ?? 0;
      if (existingCount > 0) duplicates.push({ placeKey: p.key, name: p.name, date, kind: 'exists_already', count: existingCount });
    }
  }

  return {
    placeCount: parsed.places.length,
    visitCount,
    plannedCount,
    datelessPlaces: parsed.places.filter((p) => p.visits.length === 0 && p.planned.length === 0).map((p) => p.name),
    invalid: parsed.invalid,
    duplicates,
    matchedPlaces,
    needsLocation,
    yearCounts,
  };
}

export interface PayloadOptions {
  /** Skip visits whose (place, date) already exists in the account. Default true. */
  skipExisting: boolean;
  /** Collapse repeats of the same (place, date) inside the input into one. Default false (keep as given). */
  collapseRepeats: boolean;
}

/**
 * Build the RPC payload. Visit refs are stable per (place, date, occurrence) so re-importing the
 * same or overlapping notes never creates duplicates, while intentional same-day repeats stay distinct.
 */
export function buildImportPayload(
  parsed: ParseResult,
  analysis: ImportAnalysis,
  opts: PayloadOptions = { skipExisting: true, collapseRepeats: false },
): ImportPayloadPlace[] {
  return parsed.places.map((p) => {
    const match = analysis.matchedPlaces[p.key];
    const seen = new Map<string, number>();
    const visits: ImportPayloadPlace['visits'] = [];
    for (const v of p.visits) {
      const n = seen.get(v.date) ?? 0;
      seen.set(v.date, n + 1);
      if (opts.collapseRepeats && n > 0) continue;
      const existingCount = match?.visitDates.filter((d) => d === v.date).length ?? 0;
      if (opts.skipExisting && n < existingCount) continue;
      visits.push({
        date: v.date,
        ref: `imp:${p.key}:${v.date}:${n}`,
        ...(v.rating != null ? { rating: v.rating } : {}),
        ...(v.amount != null ? { amount: v.amount } : {}),
        ...(v.memo ? { memo: v.memo } : {}),
      });
    }
    const planned = [...p.planned]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 1) // 장소당 진행 중인 예정은 하나 (가장 가까운 날짜)
      .map((v) => ({ date: v.date, ref: `imp:${p.key}:planned:${v.date}` }));
    return { name: p.name, user_place_id: match?.userPlaceId ?? null, visits, planned };
  });
}

/** Stable hash of the payload (batch idempotency key). */
export async function hashPayload(payload: ImportPayloadPlace[]): Promise<string> {
  const canonical = JSON.stringify(
    [...payload]
      .map((p) => ({ n: normalizeName(p.name), v: p.visits.map((v) => v.ref).sort(), p: p.planned.map((v) => v.ref).sort() }))
      .sort((a, b) => a.n.localeCompare(b.n)),
  );
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
