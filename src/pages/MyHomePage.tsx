import { BathSprite } from '@/components/BathSprite';
/** /my — personal hub (mobile entry point to calendar, statistics, plans, import and settings). */
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, CalendarDays, ChevronRight, Download, Heart, MapPinned, Settings, Shield, SquareDashed } from 'lucide-react';
import { api } from '@/lib/api';
import { useMyAtlas } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { computeStats } from '@/lib/domain/stats';
import { formatDotDate } from '@/lib/domain/dates';
import { relativeDays } from '@/lib/format';
import { categoryLabel } from '@/components/SaunaBits';
import { ButtonLink, ErrorState, LoadingBlock, PageHeader, Stat } from '@/components/ui';

const LINKS = [
  { to: '/my/map', label: '나의 한탕 지도', icon: Heart },
  { to: '/my/calendar', label: '한탕 일지', icon: CalendarDays },
  { to: '/my/statistics', label: '한탕 결산', icon: BarChart3 },
  { to: '/my/wishlist', label: '방문 예정', icon: Heart },
  { to: '/my/plans', label: '나의 탕 도면', icon: SquareDashed },
  { to: '/my/import', label: '데이터 가져오기', icon: Download },
  { to: '/my/locations', label: '미확인 장소 위치 등록', icon: MapPinned },
  { to: '/my/settings', label: '설정', icon: Settings },
];

export function MyHomePage() {
  const user = useAuth((s) => s.user);
  const { atlas, isLoading, error, refetch } = useMyAtlas();
  const profile = useQuery({ queryKey: ['profile', user?.id], queryFn: () => api.getMyProfile(), enabled: Boolean(user) });
  const admin = useQuery({ queryKey: ['isAdmin', user?.id], queryFn: () => api.isAdmin(), enabled: Boolean(user) && api.mode === 'supabase', staleTime: 300_000 });

  if (isLoading) return <LoadingBlock className="h-full" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!atlas) return null;
  const stats = computeStats({ visits: atlas.data.visits, summaries: atlas.summaries, today: atlas.today, categoryLabel });
  const recent = atlas.data.visits
    .filter((v) => v.visit_date <= atlas.today)
    .sort((a, b) => b.visit_date.localeCompare(a.visit_date) || b.created_at.localeCompare(a.created_at))
    .slice(0, 5);
  const unlocatedCount = atlas.summaries.filter((s) => !s.hasLocation).length;
  const upcoming = atlas.data.wishlists
    .filter((w) => w.status === 'planned' && w.planned_date && w.planned_date >= atlas.today)
    .sort((a, b) => a.planned_date!.localeCompare(b.planned_date!))
    .slice(0, 3);

  return (
    <div className="mx-auto max-w-3xl pb-12">
      <div className="archive-welcome member-pass"><BathSprite name="resting" size={88} /><PageHeader eyebrow="정식 한탕주의자 · 회원증" title={profile.data?.display_name ? `${profile.data.display_name}님의 회원증` : '나의 회원증'} /></div>
      <p className="px-5 py-3 text-sm text-mute">첫 방문 {stats.firstVisit ?? '기록 전'} · 탕 도면 {atlas.data.plans.length}장</p>
      <div className="grid grid-cols-3 gap-4 px-5 lg:px-8" data-testid="my-summary">
        <Stat label="총 방문" value={stats.totalVisits} testId="my-total-visits" />
        <Stat label="방문한 장소" value={stats.totalPlaces} testId="my-total-places" />
        <Stat label={`${atlas.today.slice(0, 4)}년 방문`} value={stats.visitsThisYear} />
      </div>

      {unlocatedCount > 0 && (
        <div className="mt-6 px-5 lg:px-8">
          <Link to="/my/locations" className="flex items-center justify-between rounded-md border border-line bg-surface px-3 py-2.5 text-[13px]" data-testid="unlocated-banner">
            <span>위치 미확인 장소 {unlocatedCount}곳 · 주소로 위치를 등록하면 지도에 표시됩니다</span>
            <ChevronRight className="size-4 shrink-0 text-mute" />
          </Link>
        </div>
      )}

      {upcoming.length > 0 && (
        <section className="mt-8 px-5 lg:px-8">
          <h2 className="mb-2 text-[15px] font-semibold">다가오는 방문 예정</h2>
          <ul className="divide-y divide-line rounded-md border border-line bg-surface">
            {upcoming.map((w) => (
              <li key={w.id}>
                <Link to={`/my/saunas/${w.user_place_id}`} className="flex items-center justify-between px-3 py-2.5 text-[14px]">
                  <span className="truncate">{atlas.byPlaceId.get(w.user_place_id)?.name}</span>
                  <span className="shrink-0 text-[12px] text-mute num">
                    {formatDotDate(w.planned_date!)} · {relativeDays(w.planned_date!, atlas.today)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8 px-5 lg:px-8">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">최근 방문</h2>
          <ButtonLink to="/visits/new" size="sm" variant="primary">
            기록 추가
          </ButtonLink>
        </div>
        {recent.length === 0 ? (
          <p className="text-[13px] text-mute">
            아직 방문 기록이 없습니다. 예전 기록이 있다면{' '}
            <Link to="/my/import" className="text-pine">
              가져오기
            </Link>
            로 한 번에 옮길 수 있습니다.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {recent.map((v) => (
              <li key={v.id}>
                <Link to={`/my/saunas/${v.user_place_id}`} className="flex items-center justify-between py-2.5 text-[14px]">
                  <span className="truncate">{atlas.byPlaceId.get(v.user_place_id)?.name}</span>
                  <span className="shrink-0 text-[12px] text-mute num">{formatDotDate(v.visit_date)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <nav className="mt-8 px-5 lg:hidden" aria-label="MY 메뉴">
        <ul className="divide-y divide-line rounded-md border border-line bg-surface">
          {[...LINKS, ...(admin.data ? [{ to: '/admin/reports', label: '신고 관리', icon: Shield }] : [])].map((l) => (
            <li key={l.to}>
              <Link to={l.to} className="flex h-12 items-center gap-3 px-4 text-[14px]">
                <l.icon className="size-[18px] text-mute" strokeWidth={1.75} />
                <span className="flex-1">{l.label}</span>
                <ChevronRight className="size-4 text-mute" />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}
