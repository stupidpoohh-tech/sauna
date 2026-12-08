import { SaunaIllustration } from '@/components/SaunaIllustration';
import { BathSprite } from '@/components/BathSprite';
import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Pencil, Plus, Search, Star, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useMyAtlas, useMyMutation, MY_KEY } from '@/hooks/useAtlas';
import type { PlaceSummary } from '@/lib/domain/places';
import { formatDotDate, isValidISODate } from '@/lib/domain/dates';
import { normalizeName, provinceOf } from '@/lib/domain/normalize';
import { relativeDays } from '@/lib/format';
import { zoneLabel } from '@/lib/floorplan/types';
import { CATEGORIES, CATEGORY_LABEL, type Category, type Wishlist } from '@/lib/types';
import { PlanThumb } from '@/components/plan/PlanSvg';
import { PlacePicker, resolvePlaceChoice, type PlaceChoice } from '@/components/PlacePicker';
import { categoryLabel } from '@/components/SaunaBits';
import { Button, ButtonLink, Chip, ConfirmDialog, EmptyState, ErrorState, Field, Input, LoadingBlock, PageHeader, Segmented, Select, Sheet, Stat, Textarea } from '@/components/ui';
import { toast } from '@/stores/toast';
import { cn } from '@/lib/cn';

type Tab = 'visited' | 'wishlist' | 'favorite' | 'plans';
const TABS: { value: Tab; label: string; path: string }[] = [
  { value: 'visited', label: '방문한 탕', path: '/my/collection' },
  { value: 'wishlist', label: '방문 예정', path: '/my/wishlist' },
  { value: 'favorite', label: '즐겨찾기', path: '/my/collection?tab=favorite' },
  { value: 'plans', label: '나의 탕 도면', path: '/my/plans' },
];

export function CollectionPage({ initialTab }: { initialTab?: Tab }) {
  const location = useLocation();
  const navigate = useNavigate();
  const tab: Tab = initialTab ?? ((new URLSearchParams(location.search).get('tab') as Tab | null) ?? 'visited');
  const { atlas, isLoading, error, refetch } = useMyAtlas();

  if (isLoading) return <LoadingBlock className="h-full" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!atlas) return null;

  const visited = atlas.summaries.filter((s) => s.visitCount > 0);
  const withPlan = atlas.summaries.filter((s) => s.plans.some((p) => p.canvas_data.objects.length > 0));

  return (
    <div className="mx-auto max-w-6xl pb-10">
      <PageHeader eyebrow="목욕탕 수집 기록" title="한탕 도감" />
      <div className="grid grid-cols-3 gap-4 px-5 lg:px-8" data-testid="collection-summary">
        <Stat label="전체 컬렉션" value={atlas.summaries.length} />
        <Stat label="방문한 장소" value={visited.length} />
        <Stat label="평면도 완성" value={withPlan.length} />
      </div>
      <div className="no-scrollbar mt-5 flex gap-1 overflow-x-auto border-b border-line px-5 lg:px-8" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.value}
            role="tab"
            aria-selected={tab === t.value}
            type="button"
            onClick={() => navigate(t.path)}
            className={cn('-mb-px h-11 shrink-0 border-b-2 px-3 text-[14px] whitespace-nowrap', tab === t.value ? 'border-ink font-medium text-ink' : 'border-transparent text-mute hover:text-ink')}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="px-5 pt-4 lg:px-8">
        {tab === 'visited' && <PlaceGrid summaries={atlas.summaries} mode="visited" />}
        {tab === 'favorite' && <PlaceGrid summaries={atlas.summaries.filter((s) => s.isFavorite)} mode="favorite" />}
        {tab === 'wishlist' && <WishlistTab />}
        {tab === 'plans' && <PlansTab />}
      </div>
    </div>
  );
}

type SortKey = 'count' | 'recent' | 'first' | 'rating' | 'name';

function PlaceGrid({ summaries, mode }: { summaries: PlaceSummary[]; mode: 'visited' | 'favorite' }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('count');
  const [region, setRegion] = useState('');
  const [category, setCategory] = useState<Category | ''>('');
  const [plan, setPlan] = useState<'any' | 'with' | 'without'>('any');
  const base = mode === 'visited' ? summaries.filter((s) => s.visitCount > 0 || !s.wishlist) : summaries;
  const regions = [...new Set(base.map((s) => provinceOf(s.region) ?? '지역 미확인'))].sort();

  const list = useMemo(() => {
    const n = normalizeName(q);
    const sorted = base
      .filter((s) => !n || normalizeName(s.name).includes(n))
      .filter((s) => !region || (provinceOf(s.region) ?? '지역 미확인') === region)
      .filter((s) => !category || s.category === category)
      .filter((s) => (plan === 'with' ? s.plans.length > 0 : plan === 'without' ? s.plans.length === 0 : true));
    const cmp: Record<SortKey, (a: PlaceSummary, b: PlaceSummary) => number> = {
      count: (a, b) => b.visitCount - a.visitCount || (a.collectionNumber ?? 1e9) - (b.collectionNumber ?? 1e9),
      recent: (a, b) => (b.lastVisit ?? '').localeCompare(a.lastVisit ?? ''),
      first: (a, b) => (a.collectionNumber ?? 1e9) - (b.collectionNumber ?? 1e9) || a.name.localeCompare(b.name, 'ko'),
      rating: (a, b) => (b.avgRating ?? -1) - (a.avgRating ?? -1),
      name: (a, b) => a.name.localeCompare(b.name, 'ko'),
    };
    return sorted.sort(cmp[sort]);
  }, [base, q, region, category, plan, sort]);

  if (base.length === 0)
    return mode === 'favorite' ? (
      <EmptyState title="즐겨찾기한 장소가 없습니다" body="장소 상세 화면에서 별 아이콘을 눌러 추가할 수 있습니다." />
    ) : (
      <EmptyState icon={<BathSprite name="bucket" />} title="첫 번째 탕을 수집해 보세요." body="방문을 기록하면 처음 방문한 순서대로 번호가 붙어 도감처럼 쌓입니다." action={<ButtonLink to="/visits/new" variant="primary">방문 기록하기</ButtonLink>} />
    );

  return (
    <>
      <div className="mb-4 flex flex-col gap-2 lg:flex-row lg:items-center">
        <label className="relative lg:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-mute" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="컬렉션 검색" aria-label="컬렉션 검색" className="h-10 w-full rounded-md border border-line-strong bg-surface pr-3 pl-9 text-[15px] focus:border-pine focus:outline-none" />
        </label>
        <div className="no-scrollbar flex gap-2 overflow-x-auto">
          <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="h-10 w-auto shrink-0" aria-label="정렬">
            <option value="first">최초 방문순</option>
            <option value="count">방문 횟수순</option>
            <option value="recent">최근 방문순</option>
            <option value="rating">만족도순</option>
            <option value="name">이름순</option>
          </Select>
          <Select value={region} onChange={(e) => setRegion(e.target.value)} className="h-10 w-auto shrink-0" aria-label="지역">
            <option value="">전체 지역</option>
            {regions.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </Select>
          <Select value={category} onChange={(e) => setCategory(e.target.value as Category | '')} className="h-10 w-auto shrink-0" aria-label="시설 유형">
            <option value="">전체 유형</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABEL[c]}
              </option>
            ))}
          </Select>
          <Select value={plan} onChange={(e) => setPlan(e.target.value as typeof plan)} className="h-10 w-auto shrink-0" aria-label="평면도">
            <option value="any">평면도 전체</option>
            <option value="with">평면도 있음</option>
            <option value="without">평면도 없음</option>
          </Select>
        </div>
      </div>
      {list.length === 0 ? (
        <EmptyState title="조건에 맞는 장소가 없습니다" />
      ) : (
        <ul className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5" data-testid="collection-grid">
          {list.map((s) => (
            <CollectionCard key={s.place.id} s={s} />
          ))}
        </ul>
      )}
    </>
  );
}

function CollectionCard({ s }: { s: PlaceSummary }) {
  return (
    <li>
      <Link to={`/my/saunas/${s.place.id}`} className="collection-ticket group block" data-testid="collection-card">
        <div className="relative">
          <div className="specimen"><SaunaIllustration id={s.place.sauna_id} category={s.category} name={s.name} size={100}/>
            {s.plans[0]?.canvas_data.objects.length ? <PlanThumb plan={s.plans[0].canvas_data} className="absolute bottom-1 right-1 size-12 rounded border border-line bg-white" title={s.name+' 탕 도면'}/> : <small>도면 미등록</small>}
          </div>
          <span className="absolute top-2 left-2 rounded-sm bg-[#f6cc57] px-1.5 py-0.5 text-[11px] text-mute num">{s.collectionNumber ? `No.${String(s.collectionNumber).padStart(3, '0')}` : s.wishlist ? '예정' : '—'}</span>
          {s.isFavorite && <Star className="absolute top-2 right-2 size-4 fill-wood text-wood" />}
        </div>
        <p className="mt-2 truncate text-[14px] font-medium">{s.name}</p>
        <p className="truncate text-[12px] text-mute">{s.region ?? (s.sauna ? categoryLabel(s.category) : '위치 미확인')}</p>
        <p className="mt-0.5 text-[12px] text-mute num">{s.firstVisit ? `${formatDotDate(s.firstVisit)} 첫 방문 · ${s.visitCount}회` : '방문일 미확인 · 0회'}</p>
      </Link>
    </li>
  );
}

// ── wishlist ──────────────────────────────────────────────────────────────
function WishlistTab() {
  const { atlas } = useMyAtlas();
  const [addOpen, setAddOpen] = useState(false);
  const [edit, setEdit] = useState<Wishlist | null>(null);
  const [complete, setComplete] = useState<Wishlist | null>(null);
  const [remove, setRemove] = useState<Wishlist | null>(null);
  const del = useMyMutation((id: string) => api.deleteWishlist(id), { success: '방문 예정에서 삭제했습니다.', onSuccess: () => setRemove(null) });
  if (!atlas) return null;
  const items = atlas.data.wishlists
    .filter((w) => w.status === 'planned')
    .sort((a, b) => a.priority - b.priority || (a.planned_date ?? '9999').localeCompare(b.planned_date ?? '9999'));

  return (
    <>
      <div className="mb-4 flex justify-end">
        <Button variant="primary" size="sm" onClick={() => setAddOpen(true)}>
          <Plus className="size-4" /> 방문 예정 추가
        </Button>
      </div>
      {items.length === 0 ? (
        <EmptyState title="다음 한탕을 찾아 떠나볼까요?" body="가 보고 싶은 사우나를 담아 두세요. 방문 예정은 방문 횟수에 포함되지 않습니다." />
      ) : (
        <ul className="divide-y divide-line" data-testid="wishlist">
          {items.map((w) => {
            const s = atlas.byPlaceId.get(w.user_place_id);
            const overdue = w.planned_date && w.planned_date < atlas.today;
            return (
              <li key={w.id} className="flex items-start gap-3 py-3.5">
                <Link to={`/my/saunas/${w.user_place_id}`} className="w-14 shrink-0">
                  <PlanThumb plan={s?.plans[0]?.canvas_data} category={s?.category} className="aspect-square overflow-hidden rounded-md border border-line" />
                </Link>
                <div className="min-w-0 flex-1">
                  <Link to={`/my/saunas/${w.user_place_id}`} className="block truncate text-[15px] font-medium">
                    {s?.name}
                  </Link>
                  <p className="text-[12px] text-mute num">
                    {w.planned_date ? `${formatDotDate(w.planned_date)} (${relativeDays(w.planned_date, atlas.today)})` : '날짜 미정'} · 우선순위 {['', '높음', '보통', '낮음'][w.priority]}
                    {s && s.visitCount > 0 && ` · ${s.visitCount}회 방문`}
                  </p>
                  {w.purpose && <p className="mt-0.5 text-[13px]">{w.purpose}</p>}
                  {w.memo && <p className="mt-0.5 text-[12px] text-mute">{w.memo}</p>}
                  {overdue && <p className="mt-0.5 text-[12px] text-[#8a6a3a]">예정일이 지났습니다. 다녀왔다면 방문 완료로 전환하세요.</p>}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <Button size="sm" variant="primary" onClick={() => setComplete(w)} data-testid="complete-wishlist">
                    <CalendarCheck className="size-4" /> 방문 완료
                  </Button>
                  <div className="flex">
                    <button type="button" aria-label="수정" className="p-2 text-mute hover:text-ink" onClick={() => setEdit(w)}>
                      <Pencil className="size-4" />
                    </button>
                    <button type="button" aria-label="삭제" className="p-2 text-mute hover:text-danger" onClick={() => setRemove(w)}>
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <WishlistSheet open={addOpen || Boolean(edit)} item={edit} onClose={() => (setAddOpen(false), setEdit(null))} />
      {complete && <CompleteSheet w={complete} onClose={() => setComplete(null)} />}
      <ConfirmDialog open={Boolean(remove)} onClose={() => setRemove(null)} title="방문 예정에서 삭제할까요?" confirmLabel="삭제" danger loading={del.isPending} onConfirm={() => remove && del.mutate(remove.id)} />
    </>
  );
}

function WishlistSheet({ open, item, onClose }: { open: boolean; item: Wishlist | null; onClose: () => void }) {
  const { atlas } = useMyAtlas();
  const [choice, setChoice] = useState<PlaceChoice | null>(null);
  const [date, setDate] = useState('');
  const [priority, setPriority] = useState<'1' | '2' | '3'>('2');
  const [purpose, setPurpose] = useState('');
  const [memo, setMemo] = useState('');
  const [lastItem, setLastItem] = useState<string | null | undefined>(undefined);
  if (open && lastItem !== (item?.id ?? null)) {
    setLastItem(item?.id ?? null);
    setChoice(item && atlas ? { kind: 'place', placeId: item.user_place_id, name: atlas.byPlaceId.get(item.user_place_id)?.name ?? '' } : null);
    setDate(item?.planned_date ?? '');
    setPriority(String(item?.priority ?? 2) as '1' | '2' | '3');
    setPurpose(item?.purpose ?? '');
    setMemo(item?.memo ?? '');
  }
  if (!open && lastItem !== undefined) setLastItem(undefined);

  const save = useMyMutation(
    async () => {
      const patch = { planned_date: date || null, priority: Number(priority) as 1 | 2 | 3, purpose: purpose.trim() || null, memo: memo.trim() || null };
      if (item) return api.updateWishlist(item.id, patch);
      const placeId = await resolvePlaceChoice(choice!);
      await api.createWishlist({ user_place_id: placeId, ...patch });
    },
    { success: item ? '수정했습니다.' : '방문 예정에 추가했습니다.', onSuccess: onClose },
  );
  if (!atlas) return null;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={item ? '방문 예정 수정' : '방문 예정 추가'}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button variant="primary" disabled={!choice || (date !== '' && !isValidISODate(date))} loading={save.isPending} onClick={() => save.mutate(undefined)}>
            저장
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {!item &&
          (choice ? (
            <div className="flex items-center justify-between rounded-md border border-pine bg-pine-soft/50 px-3 py-2">
              <span className="text-[14px] font-medium">{choice.name}</span>
              <Button size="sm" variant="ghost" onClick={() => setChoice(null)}>
                변경
              </Button>
            </div>
          ) : (
            <PlacePicker summaries={atlas.summaries} value={choice} onChange={setChoice} returnTo="/my/wishlist" />
          ))}
        <div className="grid grid-cols-2 gap-3">
          <Field label="희망 방문일" htmlFor="w-date" optional>
            <Input id="w-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="우선순위">
            <Segmented
              size="sm"
              value={priority}
              onChange={setPriority}
              options={[
                { value: '1', label: '높음' },
                { value: '2', label: '보통' },
                { value: '3', label: '낮음' },
              ]}
            />
          </Field>
        </div>
        <Field label="방문 목적" htmlFor="w-purpose" optional>
          <Input id="w-purpose" value={purpose} maxLength={200} onChange={(e) => setPurpose(e.target.value)} placeholder="예: 노천탕 확인, 평면도 보완" />
        </Field>
        <Field label="메모" htmlFor="w-memo" optional>
          <Textarea id="w-memo" value={memo} maxLength={2000} onChange={(e) => setMemo(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

function CompleteSheet({ w, onClose }: { w: Wishlist; onClose: () => void }) {
  const { atlas } = useMyAtlas();
  const today = atlas?.today ?? '';
  const [date, setDate] = useState(w.planned_date && w.planned_date <= today ? w.planned_date : today);
  const done = useMyMutation(() => api.completeWishlist(w.id, date), { success: '방문 완료로 기록했습니다.', onSuccess: onClose });
  const valid = isValidISODate(date) && date <= today;
  return (
    <Sheet
      open
      onClose={onClose}
      title="방문 완료로 전환"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button variant="primary" disabled={!valid} loading={done.isPending} onClick={() => done.mutate(undefined)} data-testid="confirm-complete">
            방문 기록 만들기
          </Button>
        </div>
      }
    >
      <p className="mb-3 text-[14px]">{atlas?.byPlaceId.get(w.user_place_id)?.name}</p>
      <Field label="실제 방문 날짜" htmlFor="c-date" error={date && !valid ? '오늘 이전 날짜를 입력해 주세요.' : null}>
        <Input id="c-date" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <p className="mt-3 text-[12px] text-mute">방문 기록이 하나 만들어지고 방문 예정은 완료 처리됩니다. 같은 예정을 다시 전환해도 기록은 중복되지 않습니다.</p>
    </Sheet>
  );
}

// ── plans ─────────────────────────────────────────────────────────────────
function PlansTab() {
  const { atlas } = useMyAtlas();
  const qc = useQueryClient();
  const myPubs = useQuery({ queryKey: ['myPubs'], queryFn: () => api.myPublications() });
  if (!atlas) return null;
  const plans = atlas.data.plans.slice().sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const orphanPubs = (myPubs.data ?? []).filter((p) => !p.floor_plan_id && p.status === 'published');
  const unpublish = async (id: string) => {
    try {
      await api.unpublish(id);
      await Promise.all([qc.invalidateQueries({ queryKey: ['myPubs'] }), qc.invalidateQueries({ queryKey: MY_KEY })]);
      toast.show('공개를 취소했습니다.');
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <>
      <div className="mb-4 flex justify-end">
        <ButtonLink to="/editor/new" variant="primary" size="sm">
          <Plus className="size-4" /> 탕 설계소 · 새 도면
        </ButtonLink>
      </div>
      {plans.length === 0 ? (
        <EmptyState title="아직 만든 평면도가 없습니다" body="사진 대신 모듈로 내부를 재현합니다. 탕, 사우나, 샤워기를 끌어다 놓기만 하면 됩니다." action={<ButtonLink to="/editor/new" variant="primary">평면도 만들기</ButtonLink>} />
      ) : (
        <ul className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 lg:grid-cols-4" data-testid="plans-grid">
          {plans.map((p) => {
            const s = atlas.byPlaceId.get(p.user_place_id);
            const pub = myPubs.data?.find((x) => x.floor_plan_id === p.id);
            return (
              <li key={p.id}>
                <Link to={`/editor/${p.id}`} className="group block">
                  <PlanThumb plan={p.canvas_data} category={s?.category} className="aspect-[5/4] overflow-hidden rounded-md border border-line group-hover:border-line-strong" />
                  <p className="mt-2 truncate text-[14px] font-medium">{s?.name}</p>
                  <p className="truncate text-[12px] text-mute">
                    {[p.floor, zoneLabel(p.zone)].filter(Boolean).join(' · ')} · {pub?.status === 'published' ? `공개 v${pub.version}` : pub?.status === 'hidden' ? '비공개 처리됨' : '비공개'}
                  </p>
                  <p className="text-[11px] text-mute num">수정 {formatDotDate(p.updated_at)}</p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {orphanPubs.length > 0 && (
        <div className="mt-10">
          <p className="mb-2 text-[14px] font-semibold">원본을 삭제한 공개 탕 도면</p>
          <ul className="divide-y divide-line">
            {orphanPubs.map((p) => (
              <li key={p.id} className="flex items-center justify-between py-2.5 text-[14px]">
                <Link to={`/explore/plans/${p.id}`}>
                  {p.title} <span className="text-mute">· {p.sauna?.name}</span>
                </Link>
                <Button size="sm" onClick={() => unpublish(p.id)}>
                  공개 취소
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <Chip className="hidden">.</Chip>
    </>
  );
}
