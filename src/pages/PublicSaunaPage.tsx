import { SaunaIllustration } from '@/components/SaunaIllustration';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, Flag, Heart, MapPin, PenLine, Plus, SquareDashed } from 'lucide-react';
import { api } from '@/lib/api';
import type { PublicationSort } from '@/lib/api/types';
import type { Publication, SaunaDirectoryRow } from '@/lib/types';
import { config } from '@/lib/config';
import { kakaoMapLink } from '@/lib/kakao/kakao';
import { formatDotDate } from '@/lib/domain/dates';
import { facilitySummary, facilityTypesIncluded } from '@/lib/floorplan/ops';
import { zoneGender, zoneLabel } from '@/lib/floorplan/types';
import { CATEGORY_GROUPS } from '@/lib/floorplan/modules';
import { AtlasMap } from '@/components/map/AtlasMap';
import { PlanThumb } from '@/components/plan/PlanSvg';
import { PlanDisclaimer } from '@/components/plan/PlanViewer';
import { ReportSheet, SuggestSheet } from '@/components/SharedSheets';
import { categoryLabel, OperatingTag, saunaRegion, WishlistButton } from '@/components/SaunaBits';
import { Button, EmptyState, ErrorState, IconButton, LoadingBlock, Notice, RatingDisplay, RatingInput, SectionTitle, Segmented, Textarea } from '@/components/ui';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';

export function PublicSaunaPage() {
  const { saunaId = '' } = useParams();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['sauna', saunaId], queryFn: () => api.getSauna(saunaId) });
  if (q.isLoading) return <LoadingBlock className="h-full" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data)
    return <EmptyState title="사우나를 찾을 수 없습니다" body="삭제되었거나 비공개 처리된 장소입니다." action={<Button onClick={() => navigate('/explore')}>탐색으로</Button>} />;
  return <SaunaDetail s={q.data} />;
}

function InfoRow({ label, value, verified }: { label: string; value: React.ReactNode; verified?: string | null }) {
  return (
    <div className="grid grid-cols-[84px_1fr] gap-3 border-b border-line py-2.5 text-[14px] last:border-0">
      <dt className="text-mute">{label}</dt>
      <dd className="min-w-0 break-words">
        {value ?? <span className="text-mute">미등록</span>}
        {value && verified && <span className="ml-2 text-[12px] text-mute">확인 {formatDotDate(verified)}</span>}
      </dd>
    </div>
  );
}

function SaunaDetail({ s }: { s: SaunaDirectoryRow }) {
  const navigate = useNavigate();
  const user = useAuth((st) => st.user);
  const [sort, setSort] = useState<PublicationSort>('latest');
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const pubs = useQuery({ queryKey: ['pubs', s.id, sort], queryFn: () => api.listPublications(s.id, sort) });
  const hasLoc = s.latitude != null && s.longitude != null;
  const needLogin = (to: string) => (user ? navigate(to) : navigate(`/auth/login?next=${encodeURIComponent(to)}`));

  return (
    <div className="mx-auto max-w-5xl pb-10">
      <div className="px-3 pt-3 lg:px-6">
        <IconButton label="뒤로" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/explore'))}>
          <ArrowLeft className="size-5" />
        </IconButton>
      </div>
      <header className="px-5 pt-1 lg:px-8">
        <div className="sauna-detail-head">
          <div className="min-w-0">
            <p className="eyebrow">{categoryLabel(s.category)}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h1 className="text-[24px] font-semibold tracking-tight">{s.name}</h1>
              <OperatingTag status={s.operating_status} />
            </div>
            <p className="mt-1 text-[14px] text-mute">{s.address ?? saunaRegion(s)}</p>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
              <RatingDisplay value={s.avg_rating} count={s.review_count} />
              <span className="num text-mute">공개 탕 도면 {s.public_plan_count}</span>
            </div>
          </div>
          <SaunaIllustration id={s.id} name={s.name} category={s.category} size={128} detail/>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <Button variant="primary" onClick={() => needLogin(`/visits/new?sauna=${s.id}`)}>
            <Plus className="size-4" /> 방문 기록 추가
          </Button>
          <WishlistButton saunaId={s.id} />
          <Button onClick={() => needLogin(`/editor/new?sauna=${s.id}`)}>
            <SquareDashed className="size-4" /> 평면도 만들기
          </Button>
          <Button variant="ghost" onClick={() => (user ? setSuggestOpen(true) : needLogin(`/explore/saunas/${s.id}`))}>
            <PenLine className="size-4" /> 정보 수정 제안
          </Button>
        </div>
      </header>

      <div className="mt-6 grid gap-8 px-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,340px)] lg:px-8">
        <section>
          <SectionTitle
            action={
              <Segmented
                size="sm"
                ariaLabel="정렬"
                value={sort}
                onChange={setSort}
                options={[
                  { value: 'latest', label: '최신순' },
                  { value: 'helpful', label: '도움순' },
                  { value: 'verified', label: '최근 확인순' },
                ]}
              />
            }
          >
            내부 평면도
          </SectionTitle>
          <PlanDisclaimer className="mb-3" />
          {pubs.isLoading ? (
            <LoadingBlock />
          ) : pubs.error ? (
            <ErrorState error={pubs.error} onRetry={() => pubs.refetch()} />
          ) : pubs.data!.length === 0 ? (
            <div className="rounded-md border border-dashed border-line-strong">
              <EmptyState
                icon={<SquareDashed className="size-8" strokeWidth={1.25} />}
                title="아직 공개된 평면도가 없습니다"
                body="기억하는 내부 구조를 모듈로 조립해 첫 평면도를 공유해 주세요."
                action={<Button variant="primary" onClick={() => needLogin(`/editor/new?sauna=${s.id}`)}>평면도 만들기</Button>}
              />
            </div>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                {pubs.data!.map((p) => (
                  <PublicationCard key={p.id} p={p} />
                ))}
              </div>
              {pubs.data!.length >= 2 && (
                <Link to={`/explore/saunas/${s.id}/compare?a=${pubs.data![0].id}&b=${pubs.data![1].id}`} className="mt-3 inline-block text-[13px] text-pine underline-offset-2 hover:underline">
                  평면도 나란히 비교하기
                </Link>
              )}
            </>
          )}

          <Reviews saunaId={s.id} />
        </section>

        <aside className="space-y-6">
          {hasLoc && config.kakaoConfigured && (
            <div className="aspect-[4/3] overflow-hidden rounded-md border border-line">
              <AtlasMap points={[{ id: s.id, lat: s.latitude!, lng: s.longitude!, title: s.name }]} variant="public" selectedId={s.id} onSelect={() => {}} />
            </div>
          )}
          <dl>
            <InfoRow label="주소" value={s.address} />
            <InfoRow label="입장료" value={s.admission_fee} verified={s.last_verified_at} />
            <InfoRow label="영업시간" value={s.opening_hours} verified={s.last_verified_at} />
            <InfoRow label="전화" value={s.phone ? <a href={`tel:${s.phone}`} className="underline-offset-2 hover:underline">{s.phone}</a> : null} />
            <InfoRow
              label="링크"
              value={
                <span className="flex flex-col gap-1">
                  {s.website && (
                    <a href={s.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-pine">
                      홈페이지 <ExternalLink className="size-3" />
                    </a>
                  )}
                  <a href={s.external_place_url ?? kakaoMapLink(s.name, s.latitude, s.longitude)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-pine">
                    <MapPin className="size-3.5" /> 카카오맵에서 보기 <ExternalLink className="size-3" />
                  </a>
                </span>
              }
            />
            <InfoRow label="위치" value={hasLoc ? '확인됨' : '위치 미확인'} />
          </dl>
          <FacilityFromPlans pubs={pubs.data ?? []} />
          <button type="button" onClick={() => (user ? setReportOpen(true) : needLogin(`/explore/saunas/${s.id}`))} className="inline-flex items-center gap-1 text-[12px] text-mute hover:text-ink">
            <Flag className="size-3.5" /> 부정확한 정보 신고 (폐업·중복 등)
          </button>
        </aside>
      </div>
      {user && <SuggestSheet open={suggestOpen} onClose={() => setSuggestOpen(false)} sauna={s} />}
      {user && <ReportSheet open={reportOpen} onClose={() => setReportOpen(false)} target="sauna" targetId={s.id} title="사우나 정보 신고" />}
    </div>
  );
}

function FacilityFromPlans({ pubs }: { pubs: Publication[] }) {
  if (!pubs.length) return null;
  const best = pubs.slice().sort((a, b) => b.like_count - a.like_count)[0];
  const f = facilitySummary(best.public_canvas_data.objects);
  if (!f.length) return null;
  return (
    <div>
      <p className="eyebrow mb-2">주요 시설</p>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
        {f.slice(0, 12).map((x) => (
          <li key={x.key}>
            {x.label} <span className="num text-mute">{x.count}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[11px] text-mute">‘{best.title}’ 평면도 기준 · 사용자 제작</p>
    </div>
  );
}

const GENDER_LABEL = { female: '여성탕', male: '남성탕', shared: '공용' } as const;

export function PublicationCard({ p, compact }: { p: Publication; compact?: boolean }) {
  const types = facilityTypesIncluded(p.public_canvas_data.objects);
  const gender = zoneGender(p.zone);
  return (
    <Link to={`/explore/plans/${p.id}`} className="group block" data-testid="publication-card">
      <PlanThumb plan={p.public_canvas_data} className="aspect-[5/4] overflow-hidden rounded-md border border-line group-hover:border-line-strong" title={p.title} />
      <div className="mt-2">
        <p className="truncate text-[14px] font-medium">{p.title || '제목 없음'}</p>
        <p className="mt-0.5 truncate text-[12px] text-mute">
          {[p.floor, zoneLabel(p.zone)].filter(Boolean).join(' · ')}
          {gender && zoneLabel(p.zone) !== GENDER_LABEL[gender] && ` · ${GENDER_LABEL[gender]}`} · {p.author?.display_name ?? '알 수 없음'}
        </p>
        {!compact && (
          <>
            <p className="mt-0.5 text-[12px] text-mute num">
              작성 {formatDotDate(p.created_at)} · 수정 {formatDotDate(p.published_at)}
              {p.last_verified_at && ` · 방문 확인 ${formatDotDate(p.last_verified_at)}`}
            </p>
            <div className="mt-1 flex items-center justify-between text-[12px] text-mute">
              <span className="truncate">{types.map((t) => CATEGORY_GROUPS.find((g) => g.type === t)?.label).filter(Boolean).join(' · ')}</span>
              <span className="inline-flex shrink-0 items-center gap-1 num">
                <Heart className="size-3.5" /> {p.like_count}
              </span>
            </div>
          </>
        )}
      </div>
    </Link>
  );
}

function Reviews({ saunaId }: { saunaId: string }) {
  const user = useAuth((s) => s.user);
  const qc = useQueryClient();
  const reviews = useQuery({ queryKey: ['reviews', saunaId], queryFn: () => api.listReviews(saunaId) });
  const mine = useMemo(() => reviews.data?.find((r) => r.user_id === user?.id) ?? null, [reviews.data, user]);
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [reportId, setReportId] = useState<string | null>(null);

  const startEdit = () => {
    setRating(mine?.rating ?? null);
    setContent(mine?.content ?? '');
    setEditing(true);
  };
  const save = async () => {
    if (!rating) return;
    setBusy(true);
    try {
      await api.upsertReview(saunaId, rating, content.trim() || null);
      await Promise.all([qc.invalidateQueries({ queryKey: ['reviews', saunaId] }), qc.invalidateQueries({ queryKey: ['sauna', saunaId] })]);
      setEditing(false);
      toast.show('공개 평가를 저장했습니다.');
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!mine) return;
    try {
      await api.deleteReview(mine.id);
      await Promise.all([qc.invalidateQueries({ queryKey: ['reviews', saunaId] }), qc.invalidateQueries({ queryKey: ['sauna', saunaId] })]);
      toast.show('평가를 삭제했습니다.');
    } catch (e) {
      toast.error(e);
    }
  };

  return (
    <section className="mt-10">
      <SectionTitle action={user && !editing && <Button size="sm" onClick={startEdit}>{mine ? '내 평가 수정' : '평가 남기기'}</Button>}>공개 평가</SectionTitle>
      {editing && (
        <div className="mb-4 space-y-3 rounded-md border border-line bg-surface p-4">
          <Notice>공개 평가는 다른 사용자에게 닉네임과 함께 보입니다. 개인 방문 기록의 만족도와는 별개입니다.</Notice>
          <RatingInput value={rating} onChange={setRating} label="공개 평점" />
          <Textarea value={content} onChange={(e) => setContent(e.target.value)} maxLength={1000} placeholder="시설, 분위기, 청결 등 (선택)" />
          <div className="flex justify-end gap-2">
            {mine && (
              <Button variant="ghost" onClick={remove}>
                삭제
              </Button>
            )}
            <Button variant="ghost" onClick={() => setEditing(false)}>
              취소
            </Button>
            <Button variant="primary" disabled={!rating} loading={busy} onClick={save}>
              저장
            </Button>
          </div>
        </div>
      )}
      {reviews.isLoading ? (
        <LoadingBlock className="min-h-20" />
      ) : (reviews.data?.length ?? 0) === 0 ? (
        <p className="text-[13px] text-mute">아직 공개 평가가 없습니다.</p>
      ) : (
        <ul className="divide-y divide-line">
          {reviews.data!.map((r) => (
            <li key={r.id} className="py-3">
              <div className="flex items-center gap-2 text-[13px]">
                <RatingDisplay value={r.rating} />
                <span className="font-medium">{r.author?.display_name}</span>
                <span className="text-mute num">{formatDotDate(r.created_at)}</span>
                {user && r.user_id !== user.id && (
                  <button type="button" className="ml-auto text-[12px] text-mute hover:text-ink" onClick={() => setReportId(r.id)}>
                    신고
                  </button>
                )}
              </div>
              {r.content && <p className="mt-1 text-[14px] leading-relaxed whitespace-pre-line">{r.content}</p>}
            </li>
          ))}
        </ul>
      )}
      {reportId && <ReportSheet open onClose={() => setReportId(null)} target="review" targetId={reportId} title="평가 신고" />}
    </section>
  );
}
