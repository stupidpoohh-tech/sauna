/**
 * Choose a sauna for a visit / plan / wishlist.
 * Order: recently visited → my places → public directory search → add as personal place.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Check, MapPin, Plus, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { normalizeName } from '@/lib/domain/normalize';
import type { PlaceSummary } from '@/lib/domain/places';
import { formatDotDate } from '@/lib/domain/dates';
import { categoryLabel, saunaRegion } from '@/components/SaunaBits';
import { cn } from '@/lib/cn';
import { Spinner } from '@/components/ui';

export type PlaceChoice = { kind: 'place'; placeId: string; name: string } | { kind: 'sauna'; saunaId: string; name: string } | { kind: 'new'; name: string };

export function PlacePicker({ summaries, value, onChange, returnTo }: { summaries: PlaceSummary[]; value: PlaceChoice | null; onChange: (c: PlaceChoice | null) => void; returnTo: string }) {
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(text.trim()), 250);
    return () => window.clearTimeout(t);
  }, [text]);

  const norm = normalizeName(debounced);
  const mine = useMemo(() => {
    const list = summaries.slice().sort((a, b) => (b.lastVisit ?? '').localeCompare(a.lastVisit ?? '') || b.visitCount - a.visitCount || a.name.localeCompare(b.name, 'ko'));
    if (!norm) return list.slice(0, 8);
    return list.filter((s) => normalizeName(s.name).includes(norm) || (s.address ?? '').includes(debounced));
  }, [summaries, norm, debounced]);
  const mySaunaIds = new Set(summaries.map((s) => s.sauna?.id).filter(Boolean));
  const directory = useQuery({ queryKey: ['saunas', debounced, null, 'picker'], queryFn: () => api.listSaunas({ query: debounced, limit: 20 }), enabled: debounced.length >= 1 });
  const publicHits = (directory.data ?? []).filter((s) => !mySaunaIds.has(s.id));
  const exactMine = mine.some((s) => normalizeName(s.name) === norm);

  const isSel = (c: PlaceChoice) =>
    value && value.kind === c.kind && (c.kind === 'place' ? (value as { placeId: string }).placeId === c.placeId : c.kind === 'sauna' ? (value as { saunaId: string }).saunaId === c.saunaId : value.name === c.name);

  const Row = ({ c, title, sub }: { c: PlaceChoice; title: string; sub: string }) => (
    <li>
      <button type="button" onClick={() => onChange(isSel(c) ? null : c)} className={cn('flex w-full items-center gap-3 px-3 py-2.5 text-left', isSel(c) ? 'bg-pine-soft' : 'hover:bg-paper')} aria-pressed={Boolean(isSel(c))}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-medium">{title}</span>
          <span className="block truncate text-[12px] text-mute">{sub}</span>
        </span>
        {isSel(c) && <Check className="size-4 shrink-0 text-pine" />}
      </button>
    </li>
  );

  return (
    <div>
      <label className="relative block">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-mute" />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="사우나 이름 검색"
          aria-label="사우나 검색"
          className="h-11 w-full rounded-md border border-line-strong bg-surface pr-3 pl-9 text-[15px] focus:border-pine focus:outline-none"
          data-testid="place-search"
        />
      </label>

      <div className="mt-2 overflow-hidden rounded-md border border-line bg-surface">
        {mine.length > 0 && (
          <>
            <p className="eyebrow border-b border-line bg-paper/60 px-3 py-1.5">{norm ? '내 장소' : '최근 방문 · 내 장소'}</p>
            <ul className="divide-y divide-line">
              {mine.map((s) => (
                <Row
                  key={s.place.id}
                  c={{ kind: 'place', placeId: s.place.id, name: s.name }}
                  title={s.name}
                  sub={[s.region ?? (s.sauna ? null : '위치 미확인'), s.visitCount ? `${s.visitCount}회 방문` : '방문 전', s.lastVisit ? `최근 ${formatDotDate(s.lastVisit)}` : null].filter(Boolean).join(' · ')}
                />
              ))}
            </ul>
          </>
        )}
        {debounced && (
          <>
            <p className="eyebrow flex items-center gap-2 border-y border-line bg-paper/60 px-3 py-1.5">
              등록된 사우나 {directory.isFetching && <Spinner className="size-3" />}
            </p>
            {publicHits.length === 0 && !directory.isFetching ? (
              <p className="px-3 py-2.5 text-[13px] text-mute">일치하는 등록 사우나가 없습니다.</p>
            ) : (
              <ul className="divide-y divide-line">
                {publicHits.map((s) => (
                  <Row key={s.id} c={{ kind: 'sauna', saunaId: s.id, name: s.name }} title={s.name} sub={`${saunaRegion(s)} · ${categoryLabel(s.category)}`} />
                ))}
              </ul>
            )}
            {!exactMine && (
              <ul className="border-t border-line">
                <li>
                  <button
                    type="button"
                    onClick={() => onChange({ kind: 'new', name: debounced })}
                    className={cn('flex w-full items-center gap-3 px-3 py-2.5 text-left', value?.kind === 'new' && value.name === debounced ? 'bg-pine-soft' : 'hover:bg-paper')}
                    data-testid="add-personal-place"
                  >
                    <Plus className="size-4 shrink-0 text-pine" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px]">&lsquo;{debounced}&rsquo; 개인 장소로 추가</span>
                      <span className="block text-[12px] text-mute">위치는 나중에 확인할 수 있습니다. 공개되지 않습니다.</span>
                    </span>
                  </button>
                </li>
                <li>
                  <Link to={`/saunas/new?name=${encodeURIComponent(debounced)}&return=${encodeURIComponent(returnTo)}`} className="flex items-center gap-3 px-3 py-2.5 text-[13px] text-pine hover:bg-paper">
                    <MapPin className="size-4" /> 지도에서 찾아 공용 사우나로 등록
                  </Link>
                </li>
              </ul>
            )}
          </>
        )}
        {!debounced && mine.length === 0 && <p className="px-3 py-3 text-[13px] text-mute">이름을 입력해 다녀온 사우나를 찾아보세요.</p>}
      </div>
    </div>
  );
}

/** Resolve a PlaceChoice into a user_place id (creating the personal entry when needed). */
export async function resolvePlaceChoice(c: PlaceChoice): Promise<string> {
  if (c.kind === 'place') return c.placeId;
  if (c.kind === 'sauna') return (await api.ensurePlaceForSauna(c.saunaId)).id;
  return (await api.createPlace({ custom_name: c.name })).id;
}
