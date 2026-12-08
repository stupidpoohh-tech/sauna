/**
 * Derived per-place information. Counts, first/last visit dates and collection numbers are always
 * computed from actual visit rows — never stored — so adding/removing a visit updates everything.
 */
import type { Category, FloorPlan, Sauna, UserPlace, Visit, Wishlist } from '../types';
import { regionFromAddress } from './normalize';

export interface PlaceSummary {
  place: UserPlace;
  sauna: Sauna | null;
  name: string;
  category: Category | null;
  region: string | null;
  address: string | null;
  hasLocation: boolean;
  lat: number | null;
  lng: number | null;
  visitCount: number;
  visitsThisYear: number;
  firstVisit: string | null;
  lastVisit: string | null;
  avgRating: number | null;
  ratedCount: number;
  totalSpent: number;
  spentCount: number;
  collectionNumber: number | null;
  wishlist: Wishlist | null;
  plans: FloorPlan[];
  isFavorite: boolean;
}

export function placeName(place: UserPlace, sauna: Sauna | null | undefined): string {
  return sauna?.name ?? place.custom_name ?? '이름 없는 장소';
}

export function buildPlaceSummaries(input: {
  places: UserPlace[];
  visits: Visit[];
  wishlists: Wishlist[];
  plans: FloorPlan[];
  today: string;
}): PlaceSummary[] {
  const { places, visits, wishlists, plans, today } = input;
  const year = today.slice(0, 4);
  const byPlace = new Map<string, Visit[]>();
  for (const v of visits) {
    if (v.visit_date > today) continue; // 미래 날짜는 방문으로 집계하지 않음
    const list = byPlace.get(v.user_place_id) ?? [];
    list.push(v);
    byPlace.set(v.user_place_id, list);
  }
  const activeWish = new Map<string, Wishlist>();
  for (const w of wishlists) if (w.status === 'planned') activeWish.set(w.user_place_id, w);
  const plansByPlace = new Map<string, FloorPlan[]>();
  for (const p of plans) {
    const list = plansByPlace.get(p.user_place_id) ?? [];
    list.push(p);
    plansByPlace.set(p.user_place_id, list);
  }

  const summaries: PlaceSummary[] = places.map((place) => {
    const sauna = place.sauna ?? null;
    const vs = (byPlace.get(place.id) ?? []).slice().sort((a, b) => a.visit_date.localeCompare(b.visit_date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    const rated = vs.filter((v) => v.rating != null);
    const rating = place.rating === undefined ? (rated.at(-1)?.rating ?? null) : place.rating;
    const spent = vs.filter((v) => v.amount != null);
    const hasLocation = sauna?.latitude != null && sauna?.longitude != null;
    return {
      place,
      sauna,
      name: placeName(place, sauna),
      category: sauna?.category ?? place.custom_category ?? null,
      region: sauna?.region ?? regionFromAddress(sauna?.address) ?? place.custom_region ?? null,
      address: sauna?.address ?? null,
      hasLocation,
      lat: hasLocation ? sauna!.latitude : null,
      lng: hasLocation ? sauna!.longitude : null,
      visitCount: vs.length,
      visitsThisYear: vs.filter((v) => v.visit_date.startsWith(year)).length,
      firstVisit: vs[0]?.visit_date ?? null,
      lastVisit: vs[vs.length - 1]?.visit_date ?? null,
      avgRating: rating,
      ratedCount: rating == null ? 0 : 1,
      totalSpent: spent.reduce((s, v) => s + (v.amount ?? 0), 0),
      spentCount: spent.length,
      collectionNumber: null,
      wishlist: activeWish.get(place.id) ?? null,
      plans: (plansByPlace.get(place.id) ?? []).slice().sort(comparePlans),
      isFavorite: place.is_favorite,
    };
  });

  assignCollectionNumbers(summaries, byPlace);
  return summaries;
}

export function comparePlans(a: FloorPlan, b: FloorPlan): number {
  return a.sort_order - b.sort_order || a.floor.localeCompare(b.floor, 'ko') || a.created_at.localeCompare(b.created_at);
}

/**
 * Collection number = order of first visit. Ties (same first-visit date) are broken by the
 * earliest-created visit row on that date, then place creation time, then id — all stable.
 */
function assignCollectionNumbers(summaries: PlaceSummary[], byPlace: Map<string, Visit[]>) {
  const visited = summaries.filter((s) => s.firstVisit);
  const firstRowCreated = (s: PlaceSummary) => {
    const vs = byPlace.get(s.place.id) ?? [];
    return vs
      .filter((v) => v.visit_date === s.firstVisit)
      .map((v) => v.created_at)
      .sort()[0];
  };
  visited.sort(
    (a, b) =>
      a.firstVisit!.localeCompare(b.firstVisit!) ||
      firstRowCreated(a).localeCompare(firstRowCreated(b)) ||
      a.place.created_at.localeCompare(b.place.created_at) ||
      a.place.id.localeCompare(b.place.id),
  );
  visited.forEach((s, i) => (s.collectionNumber = i + 1));
}

/** Visit ordinal ("n번째 방문") for each visit within its place, by date then creation. */
export function visitOrdinals(visits: Visit[]): Map<string, number> {
  const byPlace = new Map<string, Visit[]>();
  for (const v of visits) {
    const l = byPlace.get(v.user_place_id) ?? [];
    l.push(v);
    byPlace.set(v.user_place_id, l);
  }
  const out = new Map<string, number>();
  for (const list of byPlace.values()) {
    list
      .slice()
      .sort((a, b) => a.visit_date.localeCompare(b.visit_date) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
      .forEach((v, i) => out.set(v.id, i + 1));
  }
  return out;
}

/** Marker diameter for the personal map: grows with visit count but is clamped. */
export function markerSize(visitCount: number, min = 30, max = 60): number {
  if (visitCount <= 0) return min;
  return Math.round(Math.min(max, min + Math.sqrt(visitCount - 1) * 9));
}
