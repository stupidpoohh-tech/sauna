import { SaunaIllustration } from '@/components/SaunaIllustration';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CalendarPlus, MapPin, MoreHorizontal, Pencil, Plus, Share2, SquareDashed, Star } from 'lucide-react';
import { api } from '@/lib/api';
import { useMyAtlas, useMyMutation } from '@/hooks/useAtlas';
import { visitOrdinals, type PlaceSummary } from '@/lib/domain/places';
import { formatDotDate } from '@/lib/domain/dates';
import { formatWon } from '@/lib/format';
import { facilitySummary } from '@/lib/floorplan/ops';
import { zoneLabel } from '@/lib/floorplan/types';
import { CATEGORIES, CATEGORY_LABEL, type Category, type Visit } from '@/lib/types';
import { PlanViewer } from '@/components/plan/PlanViewer';
import { BlankPlan } from '@/components/plan/PlanSvg';
import { PublishSheet } from '@/components/plan/PublishSheet';
import { categoryLabel, OperatingTag } from '@/components/SaunaBits';
import { NewFloorSheet } from '@/components/plan/PlanSheets';
import { Button, ButtonLink, ConfirmDialog, EmptyState, ErrorState, Field, IconButton, Input, LoadingBlock, Notice, RatingInput, SectionTitle, Select, Sheet, Stat, Textarea } from '@/components/ui';
import { cn } from '@/lib/cn';

export function MyPlacePage() {
  const { userPlaceId = '' } = useParams();
  const { atlas, isLoading, error, refetch } = useMyAtlas();
  const navigate = useNavigate();
  if (isLoading) return <LoadingBlock className="h-full" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  const s = atlas?.byPlaceId.get(userPlaceId);
  if (!atlas || !s) return <EmptyState title="장소를 찾을 수 없습니다" body="삭제되었거나 다른 장소와 병합되었습니다." action={<Button onClick={() => navigate('/my/collection')}>컬렉션으로</Button>} />;
  return <PlaceDetail s={s} visits={atlas.data.visits.filter((v) => v.user_place_id === s.place.id && v.visit_date <= atlas.today)} today={atlas.today} />;
}

function PlaceDetail({ s, visits, today }: { s: PlaceSummary; visits: Visit[]; today: string }) {
  const navigate = useNavigate();
  const [planIdx, setPlanIdx] = useState(0);
  const [floorOpen, setFloorOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const myPubs = useQuery({ queryKey: ['myPubs'], queryFn: () => api.myPublications() });

  const plan = s.plans[Math.min(planIdx, s.plans.length - 1)];
  const pub = plan ? myPubs.data?.find((p) => p.floor_plan_id === plan.id) : undefined;
  const ordinals = useMemo(() => visitOrdinals(visits), [visits]);
  const timeline = visits.slice().sort((a, b) => b.visit_date.localeCompare(a.visit_date) || b.created_at.localeCompare(a.created_at));
  const facilities = plan ? facilitySummary(plan.canvas_data.objects) : [];

  const rate = useMyMutation((rating: number | null) => api.updatePlace(s.place.id, { rating }), { success: "장소 평점을 저장했습니다." });
  const fav = useMyMutation(() => api.updatePlace(s.place.id, { is_favorite: !s.isFavorite }), { success: s.isFavorite ? '즐겨찾기에서 뺐습니다.' : '즐겨찾기에 추가했습니다.' });
  const wish = useMyMutation(() => api.createWishlist({ user_place_id: s.place.id }), { success: '방문 예정에 추가했습니다.' });
  const del = useMyMutation(() => api.deletePlace(s.place.id), { success: '장소와 관련 기록을 삭제했습니다.', onSuccess: () => navigate('/my/collection', { replace: true }) });

  return (
    <div className="mx-auto max-w-5xl pb-12">
      <div className="flex items-center justify-between px-3 pt-3 lg:px-6">
        <IconButton label="뒤로" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/my/collection'))}>
          <ArrowLeft className="size-5" />
        </IconButton>
        <div className="flex">
          <IconButton label={s.isFavorite ? '즐겨찾기 해제' : '즐겨찾기'} onClick={() => fav.mutate(undefined)} active={s.isFavorite} data-testid="favorite-toggle">
            <Star className={cn('size-5', s.isFavorite && 'fill-wood text-wood')} />
          </IconButton>
          <IconButton label="더보기" onClick={() => setMenuOpen(true)}>
            <MoreHorizontal className="size-5" />
          </IconButton>
        </div>
      </div>

      <header className="px-5 lg:px-8">
        <div className="sauna-detail-head">
          <div className="min-w-0">
            <p className="eyebrow num">
              {s.collectionNumber ? `No. ${String(s.collectionNumber).padStart(3, '0')}` : '컬렉션 번호 없음'} · {categoryLabel(s.category)}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h1 className="text-[24px] font-semibold tracking-tight">{s.name}</h1>
              {s.sauna && <OperatingTag status={s.sauna.operating_status} />}
            </div>
            <p className="mt-1 flex items-center gap-1 text-[14px] text-mute">
              <MapPin className="size-3.5" />
              {s.address ?? (s.sauna ? (s.region ?? '주소 미등록') : '위치 미확인')}
            </p>
          </div>
          <SaunaIllustration id={s.place.sauna_id} name={s.name} category={s.category} size={128} detail/>
        </div>
        {!s.sauna && (
          <Notice tone="warn" className="mt-3">
            아직 실제 위치가 확인되지 않은 개인 장소입니다. 지도에 표시되지 않으며, 평면도를 공개하려면 위치 확인이 필요합니다.{' '}
            <Link to={`/saunas/new?place=${s.place.id}`} className="font-medium underline" data-testid="confirm-location">
              위치 확인하기
            </Link>
          </Notice>
        )}
        {s.wishlist && (
          <p className="mt-2 text-[13px] text-pine-deep">
            방문 예정{s.wishlist.planned_date ? ` · ${formatDotDate(s.wishlist.planned_date)}` : ''} ·{' '}
            <Link to="/my/wishlist" className="underline">
              방문 예정 보기
            </Link>
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <ButtonLink to={`/visits/new?place=${s.place.id}`} variant="primary">
            <Plus className="size-4" /> 방문 기록 추가
          </ButtonLink>
          {!s.wishlist && (
            <Button onClick={() => wish.mutate(undefined)} loading={wish.isPending}>
              <CalendarPlus className="size-4" /> 방문 예정
            </Button>
          )}
          {s.sauna && <ButtonLink to={`/explore/saunas/${s.sauna.id}`}>공개 정보 보기</ButtonLink>}
        </div>
      </header>

      <div className="mt-6 grid gap-8 px-5 lg:grid-cols-[1.25fr_1fr] lg:px-8">
        {/* floor plan */}
        <section>
          <SectionTitle
            action={
              s.plans.length > 0 && (
                <Button size="sm" variant="quiet" onClick={() => setFloorOpen(true)}>
                  <Plus className="size-4" /> 탕 설계소 · 새 도면
                </Button>
              )
            }
          >
            내부 평면도
          </SectionTitle>
          {s.plans.length > 1 && (
            <div className="no-scrollbar mb-2 flex gap-1 overflow-x-auto" role="tablist" aria-label="층 선택">
              {s.plans.map((p, i) => (
                <button key={p.id} role="tab" aria-selected={i === planIdx} type="button" onClick={() => setPlanIdx(i)} className={cn('h-8 shrink-0 rounded-md border px-3 text-[13px]', i === planIdx ? 'border-ink bg-ink text-white' : 'border-line-strong')}>
                  {[p.floor, zoneLabel(p.zone)].filter(Boolean).join(' · ')}
                </button>
              ))}
            </div>
          )}
          {plan ? (
            <>
              {plan.canvas_data.objects.length > 0 ? (
                <PlanViewer plan={plan.canvas_data} className="aspect-[5/4] rounded-md border border-line" title={plan.title} />
              ) : (
                <div className="aspect-[5/4] overflow-hidden rounded-md border border-line">
                  <BlankPlan category={s.category} />
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[12px] text-mute">
                  {plan.title || '제목 없음'} · 수정 {formatDotDate(plan.updated_at)}
                  {plan.source_author_name && ` · ${plan.source_author_name}님의 평면도에서 복제`}
                  {' · '}
                  <span className={pub?.status === 'published' ? 'text-pine-deep' : ''}>{pub?.status === 'published' ? `공개 중 (v${pub.version})` : pub?.status === 'hidden' ? '비공개 처리됨' : '비공개'}</span>
                </p>
                <div className="flex gap-1.5">
                  <Button size="sm" onClick={() => setPublishOpen(true)}>
                    <Share2 className="size-4" /> {pub?.status === 'published' ? '공개 설정' : '공개하기'}
                  </Button>
                  <ButtonLink to={`/editor/${plan.id}`} size="sm" variant="primary">
                    <Pencil className="size-4" /> 편집
                  </ButtonLink>
                </div>
              </div>
            </>
          ) : (
            <div className="overflow-hidden rounded-md border border-line">
              <div className="aspect-[5/3]">
                <BlankPlan category={s.category} />
              </div>
              <div className="flex flex-col items-center gap-2 border-t border-line bg-surface px-4 py-4 text-center">
                <p className="text-[13px] text-mute">기억하는 내부를 모듈로 조립해 보세요. 층마다 따로 만들 수 있습니다.</p>
                <ButtonLink to={`/editor/new?place=${s.place.id}`} variant="primary" size="sm">
                  <SquareDashed className="size-4" /> 평면도 만들기
                </ButtonLink>
              </div>
            </div>
          )}

          {facilities.length > 0 && (
            <div className="mt-6">
              <p className="mb-2 text-[15px] font-semibold">시설 구성</p>
              <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-[14px] sm:grid-cols-3" data-testid="facility-summary">
                {facilities.map((f) => (
                  <li key={f.key} className="flex justify-between border-b border-line pb-1">
                    <span>{f.label}</span>
                    <span className="num text-mute">{f.count}개</span>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[11px] text-mute">‘{[plan.floor, zoneLabel(plan.zone)].filter(Boolean).join(' · ')}’ 평면도에 배치한 모듈 기준</p>
            </div>
          )}
        </section>

        {/* stats + timeline */}
        <section>
          <div className="grid grid-cols-3 gap-4 rounded-md border border-line bg-surface p-4" data-testid="place-stats">
            <Stat label="누적 방문" value={`${s.visitCount}회`} />
            <Stat label="올해 방문" value={`${s.visitsThisYear}회`} />
            <div className="col-span-full min-w-0"><p className="mb-2 text-sm">이 장소의 한탕 평점</p><fieldset disabled={rate.isPending}><RatingInput value={s.avgRating} onChange={v=>rate.mutate(v)}/></fieldset></div>
            <Stat label="첫 방문" value={s.firstVisit ? formatDotDate(s.firstVisit) : '—'} className="col-span-1 [&>div:first-child]:text-[15px]" />
            <Stat label="최근 방문" value={s.lastVisit ? formatDotDate(s.lastVisit) : '—'} className="[&>div:first-child]:text-[15px]" />
            <Stat label="누적 지출" value={s.spentCount ? formatWon(s.totalSpent) : '—'} sub={s.spentCount ? `${s.spentCount}회 기록` : '기록 없음'} className="[&>div:first-child]:text-[15px]" />
          </div>
          {s.place.personal_note && <p className="mt-3 rounded-md bg-surface px-4 py-3 text-[13px] leading-relaxed whitespace-pre-line text-mute">{s.place.personal_note}</p>}

          <SectionTitle className="mt-8">방문 타임라인</SectionTitle>
          {timeline.length === 0 ? (
            <p className="text-[13px] text-mute">{s.wishlist ? '아직 방문 전인 장소입니다.' : '방문 날짜가 기록되지 않았습니다.'}</p>
          ) : (
            <ol className="relative space-y-0 border-l border-line pl-4" data-testid="timeline">
              {timeline.map((v) => (
                <li key={v.id} className="relative pb-4">
                  <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-paper bg-pine-deep" />
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium num">
                        {formatDotDate(v.visit_date)} <span className="font-normal text-mute">· {ordinals.get(v.id)}번째 방문</span>
                      </p>
                      <p className="mt-0.5 flex flex-wrap gap-x-3 text-[12px] text-mute num">
                        
                        {v.amount != null && <span>{formatWon(v.amount)}</span>}
                        {v.companion && <span>{v.companion === 'alone' ? '혼자' : '함께'}</span>}
                        {v.visit_time && <span>{v.visit_time.slice(0, 5)}</span>}
                      </p>
                      {v.memo && <p className="mt-1 text-[13px] leading-relaxed whitespace-pre-line">{v.memo}</p>}
                    </div>
                    <Link to={`/visits/${v.id}/edit`} className="shrink-0 text-[12px] text-mute hover:text-ink" aria-label={`${v.visit_date} 방문 수정`}>
                      수정
                    </Link>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <NewFloorSheet open={floorOpen} onClose={() => setFloorOpen(false)} placeId={s.place.id} order={s.plans.length} />
      {plan && <PublishSheet open={publishOpen} onClose={() => setPublishOpen(false)} plan={plan} place={s} publication={pub} />}
      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={s.name}>
        <div className="-mx-2 flex flex-col">
          <button type="button" className="h-12 rounded-md px-3 text-left text-[14px] hover:bg-ink/5" onClick={() => (setMenuOpen(false), setEditOpen(true))}>
            개인 정보 편집 (이름·유형·메모)
          </button>
          <Link to={`/saunas/new?place=${s.place.id}`} className="flex h-12 items-center rounded-md px-3 text-[14px] hover:bg-ink/5">
            {s.sauna ? '다른 지점으로 위치 다시 확인' : '위치 확인하기'}
          </Link>
          {pub?.status === 'published' && (
            <Link to={`/explore/plans/${pub.id}`} className="flex h-12 items-center rounded-md px-3 text-[14px] hover:bg-ink/5">
              공개 탕 도면 보기
            </Link>
          )}
          <button type="button" className="h-12 rounded-md px-3 text-left text-[14px] text-danger hover:bg-ink/5" onClick={() => (setMenuOpen(false), setDeleteOpen(true))}>
            장소와 모든 기록 삭제
          </button>
        </div>
      </Sheet>
      <EditPlaceSheet open={editOpen} onClose={() => setEditOpen(false)} s={s} />
      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="이 장소를 삭제할까요?"
        body={`방문 기록 ${s.visitCount}건, 평면도 ${s.plans.length}개, 방문 예정이 함께 삭제됩니다. 이미 공개한 평면도 스냅샷은 남으며 나의 탕 도면에서 공개 취소할 수 있습니다.`}
        confirmLabel="삭제"
        danger
        loading={del.isPending}
        onConfirm={() => del.mutate(undefined)}
      />
      <span className="hidden">{today}</span>
    </div>
  );
}

function EditPlaceSheet({ open, onClose, s }: { open: boolean; onClose: () => void; s: PlaceSummary }) {
  const [name, setName] = useState(s.place.custom_name ?? '');
  const [category, setCategory] = useState<Category | ''>(s.place.custom_category ?? '');
  const [note, setNote] = useState(s.place.personal_note ?? '');
  const save = useMyMutation(() => api.updatePlace(s.place.id, { custom_name: name.trim() || (s.sauna ? null : s.place.custom_name), custom_category: category || null, personal_note: note.trim() || null }), {
    success: '저장했습니다.',
    onSuccess: onClose,
  });
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="개인 정보 편집"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button variant="primary" loading={save.isPending} disabled={!s.sauna && !name.trim()} onClick={() => save.mutate(undefined)}>
            저장
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {!s.sauna && (
          <>
            <Field label="장소 이름" htmlFor="ep-name">
              <Input id="ep-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="시설 유형" htmlFor="ep-cat" optional>
              <Select id="ep-cat" value={category} onChange={(e) => setCategory(e.target.value as Category | '')}>
                <option value="">미지정</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABEL[c]}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}
        <Field label="개인 메모" htmlFor="ep-note" optional hint="나만 볼 수 있습니다.">
          <Textarea id="ep-note" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
