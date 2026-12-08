import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyzeImport, buildImportPayload, hashPayload, parseImportInput, parseVisitCSV, parseVisitText } from './importParser';
import { parseDateToken } from './dates';
import { buildPlaceSummaries } from './places';
import { computeStats } from './stats';
import type { UserPlace, Visit } from '../types';

const TODAY = '2026-12-08';
const operatorText = readFileSync(new URL('../../../data/initial-import/operator-visits.txt', import.meta.url), 'utf8');

describe('parseDateToken', () => {
  it('accepts the supported formats', () => {
    expect(parseDateToken('251213')).toBe('2025-12-13');
    expect(parseDateToken('20251213')).toBe('2025-12-13');
    expect(parseDateToken('2025-12-13')).toBe('2025-12-13');
    expect(parseDateToken('2025.12.13')).toBe('2025-12-13');
    expect(parseDateToken('2025.1.3')).toBe('2025-01-03');
  });
  it('rejects impossible dates', () => {
    expect(parseDateToken('261332')).toBeNull();
    expect(parseDateToken('250230')).toBeNull();
    expect(parseDateToken('12345')).toBeNull();
  });
});

describe('operator legacy notes (기준일 2026-12-08)', () => {
  const parsed = parseVisitText(operatorText, TODAY);
  const analysis = analyzeImport(parsed, []);

  it('recognises 20 places, 47 completed visits, 1 planned, 19 visited places', () => {
    expect(parsed.places).toHaveLength(20);
    expect(analysis.placeCount).toBe(20);
    expect(analysis.visitCount).toBe(47);
    expect(analysis.plannedCount).toBe(1);
    expect(parsed.places.filter((p) => p.visits.length > 0)).toHaveLength(19);
    expect(analysis.invalid).toHaveLength(0);
  });

  it('per-place counts and names with spaces/digits', () => {
    const count = (name: string) => parsed.places.find((p) => p.name === name)?.visits.length;
    expect(count('스파레이')).toBe(10);
    expect(count('보석한증막')).toBe(9);
    expect(count('미소사우나')).toBe(5);
    expect(count('동아사우나')).toBe(4);
    expect(count('스파렉스 동묘')).toBe(1);
    expect(count('홍대24시')).toBe(1);
  });

  it('splits by year: 2025 → 4, 2026 (to 12-08) → 43', () => {
    expect(analysis.yearCounts['2025']).toBe(4);
    expect(analysis.yearCounts['2026']).toBe(43);
  });

  it('classifies 리코브 2026-12-13 as planned and keeps 라성사우나 without dates', () => {
    const ricove = parsed.places.find((p) => p.name === '리코브')!;
    expect(ricove.visits.map((v) => v.date)).toEqual(['2026-10-28']);
    expect(ricove.planned.map((v) => v.date)).toEqual(['2026-12-13']);
    expect(analysis.datelessPlaces).toEqual(['라성사우나']);
  });

  it('keeps same-day visits at different places as separate records', () => {
    const on = (d: string) => parsed.places.filter((p) => p.visits.some((v) => v.date === d)).map((p) => p.name);
    expect(on('2025-12-18').sort()).toEqual(['강변스파랜드', '스파레이'].sort());
    expect(on('2026-09-29').sort()).toEqual(['국일관', '솔로사우나레포'].sort());
    expect(on('2026-05-04').sort()).toEqual(['보석한증막', '삼모스파렉스'].sort());
    expect(analysis.duplicates).toHaveLength(0);
  });

  it('every place needs location confirmation (names only)', () => {
    expect(analysis.needsLocation).toHaveLength(20);
  });

  it('builds an idempotent payload with stable refs and hash', async () => {
    const payload = buildImportPayload(parsed, analysis);
    expect(payload.reduce((s, p) => s + p.visits.length, 0)).toBe(47);
    expect(payload.reduce((s, p) => s + p.planned.length, 0)).toBe(1);
    const refs = payload.flatMap((p) => p.visits.map((v) => v.ref));
    expect(new Set(refs).size).toBe(47);
    const again = buildImportPayload(parseVisitText(operatorText, TODAY), analysis);
    expect(await hashPayload(again)).toBe(await hashPayload(payload));
  });

  it('after import, derived statistics match the migration criteria', () => {
    // Simulate rows as the database would hold them after import_records.
    const payload = buildImportPayload(parsed, analysis);
    const places: UserPlace[] = payload.map((p, i) => ({
      id: `p${i}`,
      user_id: 'u',
      sauna_id: null,
      custom_name: p.name,
      custom_category: null,
      custom_region: null,
      is_favorite: false,
      personal_note: null,
      created_at: `2026-12-08T00:00:${String(i).padStart(2, '0')}Z`,
      updated_at: '',
    }));
    let n = 0;
    const visits: Visit[] = payload.flatMap((p, i) =>
      p.visits.map((v) => ({
        id: `v${n++}`,
        user_id: 'u',
        user_place_id: `p${i}`,
        sauna_id: null,
        visit_date: v.date,
        visit_time: null,
        status: 'completed' as const,
        rating: null,
        amount: null,
        companion: null,
        memo: null,
        import_reference: v.ref,
        created_at: `2026-12-08T01:00:${String(n).padStart(2, '0')}Z`,
        updated_at: '',
      })),
    );
    const summaries = buildPlaceSummaries({ places, visits, wishlists: [], plans: [], today: TODAY });
    const stats = computeStats({ visits, summaries, today: TODAY, categoryLabel: () => '기타' });
    expect(summaries).toHaveLength(20);
    expect(stats.totalVisits).toBe(47);
    expect(stats.totalPlaces).toBe(19);
    expect(stats.yearly).toEqual([
      { key: '2025', label: '2025', value: 4 },
      { key: '2026', label: '2026', value: 43 },
    ]);
    const lasung = summaries.find((s) => s.name === '라성사우나')!;
    expect(lasung.visitCount).toBe(0);
    expect(lasung.collectionNumber).toBeNull();
    expect(lasung.hasLocation).toBe(false);
    // collection #1 = first visited (스파레이 2025-12-13); 강변스파랜드 shares 12-18 with 스파레이's 2nd visit
    const byNo = summaries.filter((s) => s.collectionNumber).sort((a, b) => a.collectionNumber! - b.collectionNumber!);
    expect(byNo[0].name).toBe('스파레이');
    expect(byNo[1].name).toBe('강변스파랜드');
    expect(byNo).toHaveLength(19);
    // unconfirmed places never get coordinates
    expect(summaries.every((s) => s.lat === null)).toBe(true);
  });
});

describe('re-import and duplicates', () => {
  it('flags visits that already exist and skips them by default', () => {
    const parsed = parseVisitText('스파레이 251213 251218', TODAY);
    const analysis = analyzeImport(parsed, [
      { userPlaceId: 'x', name: '스파 레이', visitDates: ['2025-12-13'], hasActiveWishlist: false, locationConfirmed: true },
    ]);
    expect(analysis.duplicates).toEqual([{ placeKey: '스파레이', name: '스파레이', date: '2025-12-13', kind: 'exists_already', count: 1 }]);
    const payload = buildImportPayload(parsed, analysis);
    expect(payload[0].user_place_id).toBe('x');
    expect(payload[0].visits.map((v) => v.date)).toEqual(['2025-12-18']);
    expect(analysis.needsLocation).toHaveLength(0);
  });

  it('keeps intentional same-day repeats unless collapsed', () => {
    const parsed = parseVisitText('보석한증막 260406 260406', TODAY);
    const analysis = analyzeImport(parsed, []);
    expect(analysis.duplicates[0].kind).toBe('repeat_in_input');
    expect(buildImportPayload(parsed, analysis)[0].visits).toHaveLength(2);
    expect(buildImportPayload(parsed, analysis, { skipExisting: true, collapseRepeats: true })[0].visits).toHaveLength(1);
  });

  it('reports unparseable tokens and merges repeated place lines', () => {
    const parsed = parseVisitText('A사우나 260101 261399\nA 사우나 2026.02.03', TODAY);
    expect(parsed.places).toHaveLength(1);
    expect(parsed.places[0].visits).toHaveLength(2);
    expect(parsed.invalid).toEqual([{ line: 1, token: '261399', name: 'A사우나' }]);
  });
});

describe('CSV', () => {
  it('reads header CSV with optional columns', () => {
    const csv = 'place_name,visit_date,status,rating,amount,memo\n"스파, 레이",2026-01-02,visit,5,"12,000",좋음\n우사나,2026-12-20,planned,,,\n라성사우나,,,,,\n';
    const r = parseVisitCSV(csv, TODAY);
    expect(r.places).toHaveLength(3);
    expect(r.places[0].visits[0]).toMatchObject({ date: '2026-01-02', rating: 5, amount: 12000, memo: '좋음' });
    expect(r.places[1].planned[0].date).toBe('2026-12-20');
    expect(r.places[2].visits).toHaveLength(0);
  });
  it('auto-detects CSV vs text', () => {
    expect(parseImportInput('장소,날짜\n스파레이,251213', TODAY).format).toBe('csv');
    expect(parseImportInput(operatorText, TODAY).format).toBe('text');
  });
});
