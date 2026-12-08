import { describe, expect, it } from 'vitest';
import { computeStats, monthSummary } from './stats';
import { buildPlaceSummaries, markerSize, visitOrdinals } from './places';
import type { UserPlace, Visit, Wishlist } from '../types';

const T = '2026-12-08';
const place = (id: string, name: string, region: string | null = null): UserPlace => ({
  id, user_id: 'u', sauna_id: null, custom_name: name, custom_category: null, custom_region: region,
  is_favorite: false, personal_note: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
});
let n = 0;
const visit = (placeId: string, date: string, extra: Partial<Visit> = {}): Visit => ({
  id: `v${++n}`, user_id: 'u', user_place_id: placeId, sauna_id: null, visit_date: date, visit_time: null, status: 'completed',
  rating: null, amount: null, companion: null, memo: null, import_reference: null, created_at: `2026-01-01T00:00:${String(n).padStart(2, '0')}Z`, updated_at: '', ...extra,
});

const places = [place('p1', '가', '서울 강남구'), place('p2', '나', '부산 해운대구'), place('p3', '다')];
const visits = [
  visit('p1', '2025-12-13', { amount: 10000, rating: 4 }),
  visit('p1', '2026-01-10', { rating: 5 }),
  visit('p1', '2026-12-01'),
  visit('p2', '2026-12-05', { amount: 9000 }),
];
const wishlists: Wishlist[] = [
  { id: 'w1', user_id: 'u', user_place_id: 'p3', sauna_id: null, planned_date: '2026-12-13', priority: 2, purpose: null, memo: null, status: 'planned', completed_visit_id: null, created_at: '', updated_at: '' } as Wishlist,
];
const summaries = buildPlaceSummaries({ places, visits, wishlists, plans: [], today: T });
const stats = computeStats({ visits, summaries, today: T, categoryLabel: () => '미지정' });

describe('stats', () => {
  it('counts only completed visits and visited places', () => {
    expect(stats.totalVisits).toBe(4);
    expect(stats.totalPlaces).toBe(2); // p3 is only planned
    expect(stats.visitsThisYear).toBe(3);
    expect(stats.newPlacesThisYear).toBe(1);
  });
  it('splits new visits and revisits', () => {
    expect(stats.newVsRevisit).toEqual({ newVisits: 2, revisits: 2 });
  });
  it('groups by year, month and region', () => {
    expect(stats.yearly.map((y) => [y.key, y.value])).toEqual([['2025', 1], ['2026', 3]]);
    expect(stats.monthly.at(-1)).toMatchObject({ key: '2026-12', value: 2 });
    expect(stats.regionVisits.find((r) => r.key === '서울')?.value).toBe(3);
  });
  it('sums spending only over visits with an amount', () => {
    expect(stats.spend).toMatchObject({ total: 19000, recordedVisits: 2, avgPerRecordedVisit: 9500 });
  });
  it('uses the latest legacy rating when a place has not migrated', () => {
    expect(summaries.find((s) => s.place.id === 'p1')?.avgRating).toBe(5);
  });
  it('ignores visits dated after today', () => {
    const s = computeStats({ visits: [...visits, visit('p2', '2026-12-31')], summaries, today: T, categoryLabel: () => '' });
    expect(s.totalVisits).toBe(4);
  });
  it('monthly calendar summary', () => {
    expect(monthSummary(visits, '2026-12', T)).toEqual({ visits: 2, places: 2, newPlaces: 1, spend: 9000, spendRecorded: 1 });
  });
});

describe('places', () => {
  it('numbers the collection by first visit; planned-only places get no number', () => {
    const byId = Object.fromEntries(summaries.map((s) => [s.place.id, s]));
    expect(byId.p1.collectionNumber).toBe(1);
    expect(byId.p2.collectionNumber).toBe(2);
    expect(byId.p3.collectionNumber).toBeNull();
    expect(byId.p3.visitCount).toBe(0);
    expect(byId.p3.wishlist?.planned_date).toBe('2026-12-13');
  });
  it('orders visits per place', () => {
    const o = visitOrdinals(visits);
    expect(o.get(visits[2].id)).toBe(3);
    expect(o.get(visits[3].id)).toBe(1);
  });
  it('sizes markers by visit count within bounds', () => {
    expect(markerSize(0)).toBe(30);
    expect(markerSize(1)).toBeGreaterThanOrEqual(30);
    expect(markerSize(10)).toBeGreaterThan(markerSize(2));
    expect(markerSize(500)).toBe(60);
  });
});

describe('place ratings', () => {
  it('keeps a place rating independent of subsequent visit ratings', () => {
    const result = buildPlaceSummaries({ places: [{...places[0], rating: 3}], visits: [...visits, visit('p1', '2026-12-07', {rating: 1})], wishlists: [], plans: [], today: T });
    expect(result[0]).toMatchObject({avgRating: 3, ratedCount: 1, visitCount: 4});
  });
  it('does not revive historical ratings after clearing a place rating', () => {
    const result = buildPlaceSummaries({places: [{...places[0], rating: null}], visits, wishlists: [], plans: [], today: T});
    expect(result[0]).toMatchObject({avgRating: null, ratedCount: 0});
  });
});
