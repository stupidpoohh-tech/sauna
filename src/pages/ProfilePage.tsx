/**
 * /users/:username — 다른 한탕주의자의 공개 프로필(기존 회원증 개념을 대체).
 * 모든 값은 서버 함수가 공개 설정을 검사해 돌려준 것만 씁니다. 공개하지 않은 항목은 0이 아니라 '없음'으로 보고 숨깁니다.
 * ?preview=1 은 본인만 쓸 수 있는 미리보기이며(서버가 본인 여부를 확인), 다른 사람이 보는 항목 구성 그대로 보여 줍니다.
 */
import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Flag, Share2, X } from 'lucide-react';
import '@/home.css';
import { api } from '@/lib/api';
import type { ProfilePlace, PublicProfile } from '@/lib/social';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';
import { formatDotDate } from '@/lib/domain/dates';
import { zoneLabel } from '@/lib/floorplan/types';
import { categoryLabel } from '@/components/SaunaBits';
import { PlaceTypeArtwork } from '@/components/PlaceTypeArtwork';
import { PlanThumb } from '@/components/plan/PlanSvg';
import { AtlasMap, type MapPoint } from '@/components/map/AtlasMap';
import { ReportSheet } from '@/components/SharedSheets';
import { Button, ButtonLink, EmptyState, ErrorState, IconButton, LoadingBlock, Notice } from '@/components/ui';
import { PlanSaveButton, ProfileAvatar, RatingMarks } from '@/components/social/bits';

type Tab = 'dex' | 'map' | 'reviews' | 'plans';

export function ProfilePage() {
  const { username = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const preview = params.get('preview') === '1';
  const user = useAuth((s) => s.user);
  const profile = useQuery({ queryKey: ['public-profile', username, preview, user?.id], queryFn: () => api.getPublicProfile(username, preview), retry: false });
  const [report, setReport] = useState(false);

  if (profile.isLoading) return <LoadingBlock className="h-full" />;
  if (profile.error) return <ErrorState error={profile.error} onRetry={() => profile.refetch()} />;
  const p = profile.data;
  // 존재하지 않는 아이디와 비공개 프로필을 구분하지 않습니다(사용자 존재 여부 노출 방지).
  if (!p) return <EmptyState className="py-24" title="볼 수 있는 공개 프로필이 없습니다" body="아이디를 확인해 주세요. 공개 프로필을 켜 둔 한탕주의자만 볼 수 있습니다." action={<ButtonLink to="/">홈으로</ButtonLink>} />;

  const tabs: { id: Tab; label: string }[] = [
    ...(p.show_visited_places ? [{ id: 'dex' as const, label: '도감' }, { id: 'map' as const, label: '한탕지도' }] : []),
    ...(p.show_reviews ? [{ id: 'reviews' as const, label: '한줄평' }] : []),
    ...(p.show_public_floorplans ? [{ id: 'plans' as const, label: '도면' }] : []),
  ];
  const requested = params.get('tab') as Tab | null;
  const tab = tabs.find((t) => t.id === requested)?.id ?? tabs[0]?.id;

  const share = async () => {
    const url = new URL(`/users/${p.username}`, location.origin).href;
    try {
      if (navigator.share) await navigator.share({ title: `${p.display_name} · 한탕주의보`, url });
      else {
        await navigator.clipboard.writeText(url);
        toast.show('프로필 링크를 복사했습니다.');
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast.error(e);
    }
  };

  return (
    <div className="profile-page" data-testid="public-profile">
      {preview && (
        <div className="mt-3" data-testid="profile-preview-banner">
          <Notice tone={p.is_public ? 'info' : 'warn'}>
            미리보기 · 다른 한탕주의자에게 보이는 구성입니다.{' '}
            {!p.is_public && '지금은 공개 프로필이 꺼져 있어 다른 사람은 이 화면을 볼 수 없습니다. '}
            {p.moderation_status === 'hidden' && '운영 정책에 따라 공개가 제한된 프로필입니다. '}
            <Link to="/my/privacy" className="text-pine underline">
              공개 설정 바꾸기
            </Link>
          </Notice>
        </div>
      )}
      <header className="profile-head">
        <ProfileAvatar avatarKey={p.avatar_key} size={64} />
        <div className="min-w-0">
          <h1>{p.display_name}</h1>
          <p className="profile-id">@{p.username}</p>
          {p.bio && <p className="profile-bio">{p.bio}</p>}
        </div>
        <div className="profile-actions">
          {p.is_public && (
            <IconButton label="프로필 공유" onClick={share}>
              <Share2 className="size-5" />
            </IconButton>
          )}
          {user && !p.is_me && (
            <IconButton label="프로필 신고" onClick={() => setReport(true)}>
              <Flag className="size-5" />
            </IconButton>
          )}
        </div>
      </header>
      <PublicTicket p={p} />
      {tabs.length === 0 ? (
        <p className="py-10 text-center text-[13px] text-mute">공개한 기록이 아직 없습니다.</p>
      ) : (
        <>
          <div className="profile-tabs" role="tablist" aria-label="공개 기록">
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setParams((q) => (q.set('tab', t.id), q), { replace: true, preventScrollReset: true })}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="pt-4" role="tabpanel">
            {tab === 'dex' && <DexTab p={p} preview={preview} />}
            {tab === 'map' && <MapTab p={p} preview={preview} />}
            {tab === 'reviews' && <ReviewsTab p={p} preview={preview} />}
            {tab === 'plans' && <PlansTab p={p} preview={preview} />}
          </div>
        </>
      )}
      {report && <ReportSheet open onClose={() => setReport(false)} target="profile" targetId={p.id} title="프로필 신고" />}
    </div>
  );
}

/** MY 목욕권 디자인을 공개 통계로만 재사용. 공개한 항목이 없으면 그리지 않습니다. */
function PublicTicket({ p }: { p: PublicProfile }) {
  const items = (
    [
      [p.total_visits, '회', '누적 한탕'],
      [p.collected_count, '곳', '발견한 탕'],
      [p.review_count, '개', '한줄평'],
      [p.plan_count, '장', '공개 도면'],
    ] as const
  ).filter(([v]) => v != null) as unknown as [number, string, string][];
  if (!items.length) return null;
  const [primary, secondary] = [items.slice(0, 2), items.slice(2)];
  return (
    <div className="bath-ticket is-public" data-testid="public-ticket" aria-label="공개 한탕 기록">
      <p className="ticket-label">SAUNA ALERT · PUBLIC RECORD</p>
      <h2>{p.display_name}의 한탕</h2>
      <span className="ticket-stamp" aria-hidden="true">
        <span>
          한탕
          <br />
          주의자
        </span>
      </span>
      <div className="ticket-primary-stats">
        {primary.map(([v, unit, label]) => (
          <div key={label}>
            <p>
              <strong>{v.toLocaleString('ko-KR')}</strong>
              <span>{unit}</span>
            </p>
            <small>{label}</small>
          </div>
        ))}
      </div>
      {secondary.length > 0 && (
        <>
          <div className="ticket-perforation" aria-hidden="true" />
          <div className="ticket-secondary">
            {secondary.map(([v, unit, label]) => (
              <span key={label}>
                {label} <b>{v.toLocaleString('ko-KR')}</b>
                {unit}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function usePlaces(p: PublicProfile, preview: boolean) {
  return useQuery({ queryKey: ['public-profile', p.username, 'places', preview], queryFn: () => api.listProfilePlaces(p.username, preview) });
}

function DexTab({ p, preview }: { p: PublicProfile; preview: boolean }) {
  const user = useAuth((s) => s.user);
  const q = usePlaces(p, preview);
  if (q.isLoading) return <LoadingBlock />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data?.length) return <p className="py-8 text-center text-[13px] text-mute">공개한 도감 장소가 없습니다.</p>;
  return (
    <ul className="dex-grid" data-testid="profile-dex">
      {q.data.map((s) => (
        <li key={s.sauna_id} className="dex-card">
          <Link to={`/explore/saunas/${s.sauna_id}`} className="block">
            <div className={'dex-card-art type-' + s.category}>
              <PlaceTypeArtwork category={s.category} size={84} />
            </div>
            <div className="dex-card-body">
              <h3>{s.name}</h3>
              <p>
                {s.region ?? '지역 미확인'} · {categoryLabel(s.category)}
              </p>
            </div>
          </Link>
          <div className="dex-card-foot px-2.5 pb-2.5">
            <span className="flex items-center gap-2">
              <RatingMarks value={s.rating} size={13} />
              {s.visit_count != null && <span className="text-mute num">{s.visit_count}회</span>}
            </span>
            {user && !p.is_me && <PlanSaveButton saunaId={s.sauna_id} />}
          </div>
        </li>
      ))}
    </ul>
  );
}

function MapTab({ p, preview }: { p: PublicProfile; preview: boolean }) {
  const q = usePlaces(p, preview);
  const [selected, setSelected] = useState<string | null>(null);
  const located = useMemo(() => (q.data ?? []).filter((s) => s.latitude != null), [q.data]);
  const points: MapPoint[] = useMemo(
    () => located.map((s) => ({ id: s.sauna_id, lat: s.latitude!, lng: s.longitude!, title: s.name, count: s.visit_count ?? undefined })),
    [located],
  );
  if (q.isLoading) return <LoadingBlock />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const sel: ProfilePlace | undefined = located.find((s) => s.sauna_id === selected);
  return (
    <div>
      <div className="explorer-map" style={{ height: 'clamp(280px, 60vh, 560px)' }} data-testid="profile-map">
        <AtlasMap points={points} variant={p.show_place_visit_count ? 'personal' : 'public'} selectedId={selected} onSelect={setSelected} cooperative />
        {sel && (
          <div className="marker-summary">
            <Link to={`/explore/saunas/${sel.sauna_id}`} className="marker-summary-link">
              <span className={'explorer-art type-' + sel.category}>
                <PlaceTypeArtwork category={sel.category} size={48} />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-semibold">{sel.name}</span>
                <span className="block text-[12px] text-mute">
                  {sel.region ?? '지역 미확인'}
                  {sel.visit_count != null && ` · ${sel.visit_count}회 한탕`}
                </span>
              </span>
            </Link>
            <IconButton label="닫기" onClick={() => setSelected(null)}>
              <X className="size-4" />
            </IconButton>
          </div>
        )}
      </div>
      <p className="mt-2 text-[12px] text-mute">공개한 장소의 분포만 표시합니다. 방문 날짜와 순서는 공개되지 않습니다.{located.length < (q.data?.length ?? 0) && ` 위치 미확인 ${(q.data?.length ?? 0) - located.length}곳은 도감에서 볼 수 있습니다.`}</p>
    </div>
  );
}

function ReviewsTab({ p, preview }: { p: PublicProfile; preview: boolean }) {
  const q = useInfiniteQuery({
    queryKey: ['public-profile', p.username, 'reviews', preview],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.listProfileReviews(p.username, pageParam, preview),
    getNextPageParam: (last, pages) => {
      const n = pages.reduce((a, x) => a + x.items.length, 0);
      return n < last.total && last.items.length ? n : undefined;
    },
  });
  if (q.isLoading) return <LoadingBlock />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const items = q.data?.pages.flatMap((x) => x.items) ?? [];
  if (!items.length) return <p className="py-8 text-center text-[13px] text-mute">공개한 한줄평이 없습니다.</p>;
  return (
    <>
      <ul className="review-list" data-testid="profile-reviews">
        {items.map((r) => (
          <li key={r.id}>
            <Link to={`/explore/saunas/${r.sauna_id}?tab=reviews`} className={'explorer-art type-' + r.category} aria-label={r.sauna_name}>
              <PlaceTypeArtwork category={r.category} size={40} />
            </Link>
            <div className="min-w-0 flex-1">
              <Link to={`/explore/saunas/${r.sauna_id}?tab=reviews`} className="review-author">
                {r.sauna_name}
              </Link>
              <div className="mt-0.5 flex items-center gap-2">
                <RatingMarks value={r.rating} size={14} />
                <span className="review-meta num">{formatDotDate(r.updated_at)}</span>
              </div>
              <p className="review-body">{r.content}</p>
            </div>
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <div className="mt-2 flex justify-center">
          <Button size="sm" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
            더 보기
          </Button>
        </div>
      )}
    </>
  );
}

function PlansTab({ p, preview }: { p: PublicProfile; preview: boolean }) {
  const q = useQuery({ queryKey: ['public-profile', p.username, 'plans', preview], queryFn: () => api.listProfilePlans(p.username, preview) });
  if (q.isLoading) return <LoadingBlock />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data?.length) return <p className="py-8 text-center text-[13px] text-mute">공개한 탕 도면이 없습니다.</p>;
  return (
    <ul className="dex-grid" data-testid="profile-plans">
      {q.data.map((x) => (
        <li key={x.id}>
          <Link to={`/explore/plans/${x.id}`} className="block">
            <PlanThumb plan={x.public_canvas_data} category={x.category} className="aspect-[5/4] overflow-hidden rounded-md border border-line" title={x.title} />
            <p className="mt-1.5 truncate text-[14px] font-medium">{x.sauna_name}</p>
            <p className="truncate text-[12px] text-mute">{[x.title, x.floor, zoneLabel(x.zone)].filter(Boolean).join(' · ')}</p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
