import { NavLink, Outlet, useLocation } from 'react-router';
import { Compass, House, LayoutGrid, Plus, Shield, User } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { config } from '@/lib/config';
import { useAuth } from '@/stores/auth';
import { cn } from '@/lib/cn';

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <img src="/brand-logo.png" className="brand-logo" alt="한탕주의보" />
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

/** PC 순서: 홈 · 탕방 · 한탕 도감 · 한탕 완료(기록 버튼) · MY */
const PC_NAV = [MAIN_NAV[0], MAIN_NAV[1], MAIN_NAV[3], MAIN_NAV[2], MAIN_NAV[4]];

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
  return <header className="home-header"><NavLink className="home-logo" to="/" aria-label="한탕주의보 홈"><Logo/></NavLink><nav className="home-global-nav" aria-label="주 메뉴">{PC_NAV.map(n=><NavLink key={n.to} to={n.to} end={n.end} className={()=>activeTab(location.pathname)===n.to?'active':''}>{n.label}</NavLink>)}</nav></header>;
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
    <div className="flex h-dvh flex-col lg:flex-row">
      {/* desktop sidebar */}
      {location.pathname !== '/' && <aside className={cn((location.pathname === '/' || /^\/(my|explore)\/saunas\/[^/]+$/.test(location.pathname)) && 'home-sidebar', 'hidden w-60 shrink-0 flex-col border-r border-line bg-surface lg:flex')}>
        <div className="px-5 pt-6 pb-5">
          <NavLink to="/" aria-label="한탕주의보 홈">
            <Logo />
          </NavLink>
          <p className="mt-2 text-[12px] leading-relaxed text-mute">건전한 한탕주의를 지향합니다.</p>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3" aria-label="주 메뉴">
          {PC_NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              aria-current={!n.primary && current === n.to ? 'page' : undefined}
              className={() =>
                cn(
                  'flex h-10 items-center gap-3 rounded-md px-3 text-[14px]',
                  n.primary ? 'my-2 bg-danger font-medium text-white hover:bg-pine-deep' : current === n.to ? 'bg-pine-soft font-medium text-pine-deep' : 'text-ink hover:bg-ink/5',
                )
              }
            >
              <n.icon className="size-[18px]" strokeWidth={1.75} />
              {n.primary ? '한탕 완료' : n.label}
            </NavLink>
          ))}
          {isAdmin && (<div className="mt-4 border-t border-line pt-3">
            {(
              <NavLink to="/admin/reports" className={({ isActive }) => cn('flex h-9 items-center gap-3 rounded-md px-3 text-[13px]', isActive ? 'bg-pine-soft font-medium text-pine-deep' : 'text-mute hover:bg-ink/5 hover:text-ink')}>
                <Shield className="size-4" strokeWidth={1.75} /> 신고 관리
              </NavLink>
            )}
            <NavLink to="/admin/places" className={({ isActive }) => cn('flex h-9 items-center gap-3 rounded-md px-3 text-[13px]', isActive ? 'bg-pine-soft font-medium text-pine-deep' : 'text-mute hover:bg-ink/5 hover:text-ink')}>
              <Shield className="size-4" strokeWidth={1.75} /> 장소 정보 관리
            </NavLink>
          </div>)}
        </nav>
        <div className="border-t border-line px-5 py-3 text-[12px] text-mute">
          {config.mode === 'local' ? '로컬 체험 모드' : user ? user.email : <NavLink to="/auth/login" className="text-pine">로그인</NavLink>}
        </div>
      </aside>}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ModeBanner />
        <main className="min-h-0 flex-1 overflow-y-auto" id="main">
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
    </div>
  );
}
