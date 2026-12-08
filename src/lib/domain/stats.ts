/** Personal statistics computed from actual visit rows. No stored/hard-coded numbers. */
import type { Category, Visit } from '../types';
import { monthKey, monthsBetweenInclusive, weekdayOf } from './dates';
import { provinceOf } from './normalize';
import type { PlaceSummary } from './places';

export interface CountItem {
  key: string;
  label: string;
  value: number;
}

export interface VisitStats {
  totalVisits: number;
  totalPlaces: number;
  visitsThisYear: number;
  newPlacesThisYear: number;
  avgPerMonth: number | null;
  firstVisit: string | null;
  lastVisit: string | null;
  monthly: CountItem[]; // last 12 months ending this month
  yearly: CountItem[];
  weekday: CountItem[];
  regionPlaces: CountItem[];
  regionVisits: CountItem[];
  categoryVisits: CountItem[];
  topPlaces: { name: string; placeId: string; value: number }[];
  topRated: { name: string; placeId: string; value: number; rated: number }[];
  newVsRevisit: { newVisits: number; revisits: number };
  plans: { withPlan: number; withoutPlan: number };
  spend: {
    total: number;
    recordedVisits: number;
    avgPerRecordedVisit: number | null;
    monthly: CountItem[];
  };
}

function bump(map: Map<string, number>, key: string, by = 1) {
  map.set(key, (map.get(key) ?? 0) + by);
}

function lastNMonths(today: string, n: number): string[] {
  const [y, m] = today.split('-').map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

export function computeStats(input: {
  visits: Visit[];
  summaries: PlaceSummary[];
  today: string;
  year?: number; // restrict period charts to a year (annual archive)
  categoryLabel: (c: Category | null) => string;
}): VisitStats {
  const { summaries, today, categoryLabel } = input;
  const year = String(input.year ?? today.slice(0, 4));
  const placeById = new Map(summaries.map((s) => [s.place.id, s]));
  const visits = input.visits
    .filter((v) => v.visit_date <= today && placeById.has(v.user_place_id))
    .sort((a, b) => a.visit_date.localeCompare(b.visit_date) || a.created_at.localeCompare(b.created_at));

  const firstVisitByPlace = new Map<string, string>();
  let newVisits = 0;
  let revisits = 0;
  for (const v of visits) {
    if (!firstVisitByPlace.has(v.user_place_id)) {
      firstVisitByPlace.set(v.user_place_id, v.visit_date);
      newVisits++;
    } else revisits++;
  }

  const monthlyMap = new Map<string, number>();
  const yearlyMap = new Map<string, number>();
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
  const regionVisitMap = new Map<string, number>();
  const categoryMap = new Map<string, number>();
  const spendMonthly = new Map<string, number>();
  let spendTotal = 0;
  let spendCount = 0;

  for (const v of visits) {
    const s = placeById.get(v.user_place_id)!;
    bump(monthlyMap, monthKey(v.visit_date));
    bump(yearlyMap, v.visit_date.slice(0, 4));
    weekdayCounts[weekdayOf(v.visit_date)]++;
    bump(regionVisitMap, provinceOf(s.region) ?? '지역 미확인');
    bump(categoryMap, categoryLabel(s.category));
    if (v.amount != null) {
      spendTotal += v.amount;
      spendCount++;
      bump(spendMonthly, monthKey(v.visit_date), v.amount);
    }
  }

  const visitedPlaces = summaries.filter((s) => s.visitCount > 0);
  const regionPlaceMap = new Map<string, number>();
  for (const s of visitedPlaces) bump(regionPlaceMap, provinceOf(s.region) ?? '지역 미확인');

  const months = lastNMonths(today, 12);
  const toItems = (m: Map<string, number>): CountItem[] =>
    [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko')).map(([k, v]) => ({ key: k, label: k, value: v }));

  const first = visits[0]?.visit_date ?? null;
  const last = visits[visits.length - 1]?.visit_date ?? null;

  return {
    totalVisits: visits.length,
    totalPlaces: visitedPlaces.length,
    visitsThisYear: visits.filter((v) => v.visit_date.startsWith(year)).length,
    newPlacesThisYear: [...firstVisitByPlace.values()].filter((d) => d.startsWith(year)).length,
    avgPerMonth: first ? Math.round((visits.length / monthsBetweenInclusive(first, today)) * 10) / 10 : null,
    firstVisit: first,
    lastVisit: last,
    monthly: months.map((m) => ({ key: m, label: `${Number(m.slice(5))}월`, value: monthlyMap.get(m) ?? 0 })),
    yearly: [...yearlyMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ key: k, label: k, value: v })),
    weekday: ['월', '화', '수', '목', '금', '토', '일'].map((label, i) => ({
      key: String((i + 1) % 7),
      label,
      value: weekdayCounts[(i + 1) % 7],
    })),
    regionPlaces: toItems(regionPlaceMap),
    regionVisits: toItems(regionVisitMap),
    categoryVisits: toItems(categoryMap),
    topPlaces: visitedPlaces
      .slice()
      .sort((a, b) => b.visitCount - a.visitCount || a.name.localeCompare(b.name, 'ko'))
      .slice(0, 10)
      .map((s) => ({ name: s.name, placeId: s.place.id, value: s.visitCount })),
    topRated: visitedPlaces
      .filter((s) => s.avgRating != null)
      .sort((a, b) => b.avgRating! - a.avgRating! || b.ratedCount - a.ratedCount)
      .slice(0, 10)
      .map((s) => ({ name: s.name, placeId: s.place.id, value: Math.round(s.avgRating! * 10) / 10, rated: s.ratedCount })),
    newVsRevisit: { newVisits, revisits },
    plans: {
      withPlan: visitedPlaces.filter((s) => s.plans.length > 0).length,
      withoutPlan: visitedPlaces.filter((s) => s.plans.length === 0).length,
    },
    spend: {
      total: spendTotal,
      recordedVisits: spendCount,
      avgPerRecordedVisit: spendCount ? Math.round(spendTotal / spendCount) : null,
      monthly: months.map((m) => ({ key: m, label: `${Number(m.slice(5))}월`, value: spendMonthly.get(m) ?? 0 })),
    },
  };
}

/** Monthly calendar summary for a given YYYY-MM. */
export function monthSummary(visits: Visit[], month: string, today: string) {
  const inMonth = visits.filter((v) => v.visit_date.startsWith(month) && v.visit_date <= today);
  const places = new Set(inMonth.map((v) => v.user_place_id));
  const firstByPlace = new Map<string, string>();
  for (const v of visits.filter((x) => x.visit_date <= today).sort((a, b) => a.visit_date.localeCompare(b.visit_date))) {
    if (!firstByPlace.has(v.user_place_id)) firstByPlace.set(v.user_place_id, v.visit_date);
  }
  const newPlaces = [...places].filter((p) => firstByPlace.get(p)?.startsWith(month)).length;
  const spent = inMonth.filter((v) => v.amount != null);
  return {
    visits: inMonth.length,
    places: places.size,
    newPlaces,
    spend: spent.reduce((s, v) => s + (v.amount ?? 0), 0),
    spendRecorded: spent.length,
  };
}
