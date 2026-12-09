import { NavLink, Outlet, useLocation } from 'react-router';
import { Compass, House, LayoutGrid, Plus, Shield, User } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { config } from '@/lib/config';
import { useAuth } from '@/stores/auth';
import { cn } from '@/lib/cn';
import { IntroGuide } from './IntroGuide';

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <img src="/brand-logo.webp" className="brand-logo" alt="한탕주의보" width={564} height={188} />
    </span>
  );
}

/**
 * 글로벌 내비게이션: 홈(찾기) · 탕방(발견) · +(기록 추가 행동) · 한탕 도감(수집) · MY(관리).
 * 모바일 5칸 균등 배치로 + 버튼이 정확히 가로 중앙에 옵니다. + 는 행동 버튼이라 활성 표시를 하지 않습니다.
 * 전국한탕·회원증·탕 설계소·한탕 광장·한탕주의자 탭은 두지 않습니다.
 */
export const MAIN_NAV = [
  { to: '/', label: '홈', icon: House, end: true },
  { to: '/discover', label: '탕방', icon: Compass },
  { to: '/visits/new', label: '한탕 완료', icon: Plus, primary: true },
  { to: '/my/collection', label: '한탕 도감', icon: LayoutGrid },
  { to: '/my', label: 'MY', icon: User },
];

/** PC 순서: 홈 · 탕방 · 한탕 도감 · MY · 한탕 완료(기록 버튼) */
const PC_NAV = [MAIN_NAV[0], MAIN_NAV[1], MAIN_NAV[3], MAIN_NAV[4], MAIN_NAV[2]];

/** 도감 영역(도감·개인 지도)은 도감 탭, 나머지 /my 하위와 공개 프로필 편집은 MY 탭 */
function activeTab(pathname: string): string {
  if (pathname === '/' || pathname.startsWith('/explore')) return '/';
  if (pathname.startsWith('/discover')) return '/discover';
  if (pathname.startsWith('/visits/')) return '';
  if (pathname.startsWith('/my/collection') || pathname.startsWith('/my/map')) return '/my/collection';
  if (pathname.startsWith('/my') || pathname.startsWith('/editor') || pathname.startsWith('/admin')) return '/my';
  return '';
}

export function HomeHeader() {
  return <header className="home-header"><NavLink className="home-logo" to="/" aria-label="한탕주의보 홈"><Logo /></NavLink></header>;
}

function desktopLayout(path: string) {
  if (path.startsWith('/admin')) return 'workspace';
  if (/^\/(auth|visits)\//.test(path) || /^\/my\/(settings|profile|privacy|import)$/.test(path) || path === '/saunas/new' || path === '/editor/new') return 'form';
  if (path === '/' || path === '/discover' || path.startsWith('/users/') || path === '/my/collection' || path === '/my/map') return 'wide';
  return 'standard';
}

function useIsAdmin() {
  const user = useAuth((s) => s.user);
  return useQuery({ queryKey: ['isAdmin', user?.id], queryFn: () => api.isAdmin(), enabled: Boolean(user) && api.mode === 'supabase', staleTime: 300_000 }).data;
}

export function ModeBanner() {
  if (config.mode !== 'local') return null;
  return (
    <div className="border-b border-wood/70 bg-[#faf5ec] px-4 py-1.5 text-center text-[12px] text-[#6b5638]" data-testid="local-mode-banner">
      {config.supabaseConfigured ? <>로컬 체험 모드를 사용 중입니다. 기록은 이 브라우저에 저장됩니다. <a className="underline" href="?backend=remote">서버 모드로 열기</a></> : '로컬 체험 모드 · 이 배포본에 Supabase 설정이 없어 기록을 이 브라우저에만 저장합니다.'}
    </div>
  );
}

export function AppShell() {
  const location = useLocation();
  const isAdmin = useIsAdmin();
  const user = useAuth((s) => s.user);
  const current = activeTab(location.pathname);

  return (
    <div className="app-shell flex h-dvh flex-col">
      <header className="desktop-header">
        <div className="desktop-header-inner">
          <NavLink to="/" aria-label="한탕주의보 홈"><Logo /></NavLink>
          <nav aria-label="주 메뉴">
            {PC_NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end}
                aria-current={!n.primary && current === n.to ? 'page' : undefined}
                className={() => cn(n.primary ? 'desktop-record' : current === n.to && 'active')}>
                {n.primary && <Plus size={18} aria-hidden />}
                {n.label}
              </NavLink>
            ))}
          </nav>
          {isAdmin && <details className="desktop-admin">
            <summary aria-label="관리자 메뉴"><Shield size={18} /> 관리</summary>
            <div><NavLink to="/admin/places">장소 정보 관리</NavLink><NavLink to="/admin/reports">신고 관리</NavLink><NavLink to="/admin/analytics">분석 대시보드</NavLink></div>
          </details>}
          {!user && config.mode !== 'local' && <NavLink className="desktop-login" to="/auth/login">로그인</NavLink>}
        </div>
      </header>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ModeBanner />
        <main className="app-main min-h-0 flex-1 overflow-y-auto" data-layout={desktopLayout(location.pathname)} id="main">
          <Outlet />
        </main>
      </div>

      {/* mobile bottom nav */}
      <nav className="safe-bottom relative z-40 shrink-0 border-t border-line bg-surface/97 backdrop-blur lg:hidden" aria-label="주 메뉴">
        <ul className="mx-auto grid h-[60px] max-w-lg grid-cols-5">
          {MAIN_NAV.map((n) => (
            <li key={n.to} className="flex">
              <NavLink
                to={n.to}
                end={n.end}
                aria-label={n.label}
                aria-current={!n.primary && current === n.to ? 'page' : undefined}
                className={() => cn('flex min-h-11 flex-1 flex-col items-center justify-center gap-1 text-[11px]', n.primary ? 'text-ink' : current === n.to ? 'font-semibold text-[#103b73]' : 'text-mute')}
              >
                {n.primary ? (
                  <span className="grid size-11 place-items-center rounded-full bg-[#EC2735] text-white">
                    <n.icon className="size-6" strokeWidth={2} />
                  </span>
                ) : (
                  <>
                    <n.icon className="size-[22px]" strokeWidth={1.6} />
                    {n.label}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <IntroGuide />
    </div>
  );
}
