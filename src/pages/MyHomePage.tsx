/**
 * MY = 나의 목욕탕 아카이브. 기존 홈의 목욕권·최근 한탕, 기존 회원증(프로필)을 이곳으로 모았습니다.
 * 현재 로그인한 사용자의 개인 데이터만 표시합니다.
 * 진입점 정리: 한탕결산 = 목욕권 카드, 한탕 일지 = 최근 한탕의 '전체 기록', 프로필 관리 = 상단 '프로필 편집'.
 */
import '@/home.css';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, Download, Lock, MapPinned, MessageSquareText, Settings, Shield, SquareDashed } from 'lucide-react';
import { api } from '@/lib/api';
import { useMyAtlas } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { MyBathTicket } from '@/components/home/MyBathTicket';
import { ProfileAvatar, RatingMarks } from '@/components/social/bits';
import { ErrorState, LoadingBlock } from '@/components/ui';

export function MyHomePage() {
  const user = useAuth((s) => s.user);
  const { atlas, isLoading, error, refetch } = useMyAtlas();
  const profile = useQuery({ queryKey: ['profile', user?.id], queryFn: () => api.getMyProfile(), enabled: Boolean(user) });
  const reviews = useQuery({ queryKey: ['my-reviews', user?.id], queryFn: () => api.listMyReviews(), enabled: Boolean(user) });
  const admin = useQuery({ queryKey: ['isAdmin', user?.id], queryFn: () => api.isAdmin(), enabled: Boolean(user) && api.mode === 'supabase', staleTime: 300_000 });

  if (isLoading) return <LoadingBlock className="h-full" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!atlas) return null;

  const visits = atlas.data.visits.filter((v) => v.visit_date <= atlas.today);
  const totals = {
    visits: visits.length,
    places: atlas.summaries.filter((s) => s.visitCount > 0).length,
    year: visits.filter((v) => v.visit_date.startsWith(atlas.today.slice(0, 4))).length,
    plans: atlas.data.plans.length,
  };
  const latest = [...visits].sort((a, b) => b.visit_date.localeCompare(a.visit_date) || b.created_at.localeCompare(a.created_at)).slice(0, 3);
  const planned = atlas.data.wishlists.filter((w) => w.status === 'planned').length;
  const unlocated = atlas.summaries.filter((s) => !s.hasLocation).length;
  const p = profile.data;

  return (
    <div className="my-page">
      <header className="my-top">
        <h1>MY</h1>
      </header>


      <div className="my-grid">
        <div className="my-identity">
      <section className="my-profile" aria-label="나의 프로필" data-testid="my-profile">
        <ProfileAvatar avatarKey={p?.avatar_key} size={56} />
        <div className="min-w-0">
          <p className="my-profile-name">{p?.display_name ?? '한탕주의자'}</p>
          <p className="my-profile-bio">{p?.bio || (p?.username ? `@${p.username}` : '한줄 자기소개를 남겨 보세요.')}</p>
        </div>
        <Link to="/my/profile" className="my-profile-edit" data-testid="profile-edit-link">
          프로필 편집
        </Link>
      </section>
          <MyBathTicket totals={totals} />
          <nav className="my-shortcuts" aria-label="나의 계획과 도면">
            <Link to="/my/wishlist">
              <CalendarDays className="size-[18px] text-mute" /> 한탕 계획 <small className="num">{planned}곳</small>
            </Link>
            <Link to="/my/plans">
              <SquareDashed className="size-[18px] text-mute" /> 나의 탕 도면 <small className="num">{atlas.data.plans.length}장</small>
            </Link>
          </nav>
        </div>
        <section aria-labelledby="my-recent">
          <div className="home-section-heading">
            <h2 id="my-recent">최근 한탕</h2>
            <Link to="/my/calendar">전체 기록</Link>
          </div>
          {latest.length ? (
            <ul className="home-recent-list" data-testid="my-recent">
              {latest.map((v) => {
                const s = atlas.byPlaceId.get(v.user_place_id);
                return (
                  s && (
                    <li key={v.id}>
                      <Link className="home-recent-row" to={'/my/saunas/' + s.place.id}>
                        <time className="home-date" dateTime={v.visit_date}>
                          <small>{v.visit_date.slice(0, 4)}</small>
                          <b>{v.visit_date.slice(5).replace('-', '.')}</b>
                        </time>
                        <div className="home-recent-name">
                          <h3>{s.name}</h3>
                          <p>누적 {s.visitCount}회</p>
                        </div>
                        <RatingMarks value={s.avgRating} size={14} />
                      </Link>
                    </li>
                  )
                );
              })}
            </ul>
          ) : (
            <p className="home-empty-note">
              아직 방문 기록이 없습니다. 예전 기록이 있다면{' '}
              <Link to="/my/import" className="text-pine">
                가져오기
              </Link>
              로 옮길 수 있습니다.
            </p>
          )}
        </section>
      </div>

      <section className="my-section" aria-label="나의 공개 활동과 설정">
        <ul className="my-menu">
          <li>
            <Link to="/my/reviews">
              <MessageSquareText className="size-[18px] text-mute" /> 나의 한줄평 <small className="num">{reviews.data ? `${reviews.data.length}개` : ''}</small>
              <ChevronRight className="size-4 text-mute" />
            </Link>
          </li>
          <li>
            <Link to="/my/privacy" data-testid="privacy-link">
              <Lock className="size-[18px] text-mute" /> 개인정보 공개 설정
              <ChevronRight className="ml-auto size-4 text-mute" />
            </Link>
          </li>
          <li>
            <Link to="/my/import">
              <Download className="size-[18px] text-mute" /> 기록 가져오기
              <ChevronRight className="ml-auto size-4 text-mute" />
            </Link>
          </li>
          {unlocated > 0 && (
            <li>
              <Link to="/my/locations" data-testid="unlocated-banner">
                <MapPinned className="size-[18px] text-mute" /> 미확인 장소 위치 등록 <small className="num">{unlocated}곳</small>
                <ChevronRight className="size-4 text-mute" />
              </Link>
            </li>
          )}
          <li>
            <Link to="/my/settings">
              <Settings className="size-[18px] text-mute" /> 계정 설정
              <ChevronRight className="ml-auto size-4 text-mute" />
            </Link>
          </li>
          {admin.data && (
            <li>
              <Link to="/admin/reports">
                <Shield className="size-[18px] text-mute" /> 신고 관리
                <ChevronRight className="ml-auto size-4 text-mute" />
              </Link>
            </li>
          )}
          {admin.data && (
            <li>
              <Link to="/admin/places" data-testid="my-admin-places">
                <Shield className="size-[18px] text-mute" /> 장소 정보 관리
                <ChevronRight className="ml-auto size-4 text-mute" />
              </Link>
            </li>
          )}
          {admin.data && (
            <li>
              <Link to="/admin/analytics" data-testid="my-admin-analytics">
                <Shield className="size-[18px] text-mute" /> 분석 대시보드
                <ChevronRight className="ml-auto size-4 text-mute" />
              </Link>
            </li>
          )}
        </ul>
      </section>
    </div>
  );
}
