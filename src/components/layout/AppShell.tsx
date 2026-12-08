import { NavLink, Outlet, useLocation } from 'react-router';
import { House, BarChart3, CalendarDays, Compass, Download, LayoutGrid, Map as MapIcon, MapPinned, Plus, Settings, Shield, SquareDashed, User } from 'lucide-react';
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

const MAIN_NAV = [
  { to: '/', label: '홈', icon: House, end: true },
  { to: '/explore', label: '전국한탕', icon: Compass },
  { to: '/visits/new', label: '한탕 완료', icon: Plus, primary: true },
  { to: '/my/collection', label: '한탕 도감', icon: LayoutGrid },
  { to: '/my', label: 'MY', icon: User, end: true },
];

const MY_SUB = [
  { to: '/my/wishlist', label: '한탕 계획', icon: CalendarDays },
  { to: '/my/map', label: '나의 한탕 지도', icon: MapIcon },
  { to: '/my/calendar', label: '한탕 일지', icon: CalendarDays },
  { to: '/my/statistics', label: '한탕 결산', icon: BarChart3 },
  { to: '/my/plans', label: '나의 탕 도면', icon: SquareDashed },
  { to: '/my/import', label: '데이터 가져오기', icon: Download },
  { to: '/my/locations', label: '미확인 장소 위치 등록', icon: MapPinned },
  { to: '/my/settings', label: '설정', icon: Settings },
];

export function HomeHeader() {
  return <header className="home-header"><NavLink className="home-logo" to="/" aria-label="한탕주의보 홈"><Logo/></NavLink><nav className="home-global-nav" aria-label="주 메뉴">{MAIN_NAV.map(n=><NavLink key={n.to} to={n.to} end={n.end}>{n.label}</NavLink>)}</nav></header>;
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
  const myActive = location.pathname === '/my' || MY_SUB.some((s) => location.pathname.startsWith(s.to)) || location.pathname.startsWith('/my/wishlist') || location.pathname.startsWith('/my/saunas');

  return (
    <div className="flex h-dvh flex-col lg:flex-row">
      {/* desktop sidebar */}
      {location.pathname !== '/' && <aside className={cn((location.pathname === '/' || /^\/(my|explore)\/saunas\/[^/]+$/.test(location.pathname)) && 'home-sidebar', 'hidden w-60 shrink-0 flex-col border-r border-line bg-surface lg:flex')}>
        <div className="px-5 pt-6 pb-5">
          <NavLink to="/" aria-label="한탕주의보 홈">
            <Logo />
          </NavLink>
          <p className="mt-2 text-[12px] leading-relaxed text-mute">나의 사우나를 기록하고, 새로운 사우나를 발견하다.</p>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3" aria-label="주 메뉴">
          {MAIN_NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                cn(
                  'flex h-10 items-center gap-3 rounded-md px-3 text-[14px]',
                  n.primary ? 'my-2 bg-danger font-medium text-white hover:bg-pine-deep' : isActive || (n.to === '/my' && myActive && location.pathname === '/my') ? 'bg-pine-soft font-medium text-pine-deep' : 'text-ink hover:bg-ink/5',
                )
              }
            >
              <n.icon className="size-[18px]" strokeWidth={1.75} />
              {n.primary ? '한탕 완료' : n.label}
            </NavLink>
          ))}
          <div className="mt-4 border-t border-line pt-3">
            {MY_SUB.map((n) => (
              <NavLink key={n.to} to={n.to} className={({ isActive }) => cn('flex h-9 items-center gap-3 rounded-md px-3 text-[13px]', isActive ? 'bg-pine-soft font-medium text-pine-deep' : 'text-mute hover:bg-ink/5 hover:text-ink')}>
                <n.icon className="size-4" strokeWidth={1.75} />
                {n.label}
              </NavLink>
            ))}
            {isAdmin && (
              <NavLink to="/admin/reports" className={({ isActive }) => cn('flex h-9 items-center gap-3 rounded-md px-3 text-[13px]', isActive ? 'bg-pine-soft font-medium text-pine-deep' : 'text-mute hover:bg-ink/5 hover:text-ink')}>
                <Shield className="size-4" strokeWidth={1.75} /> 신고 관리
              </NavLink>
            )}
          </div>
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
                className={({ isActive }) => {
                  const active = n.to === '/my' ? myActive : isActive;
                  return cn('flex flex-1 flex-col items-center justify-center gap-1 text-[11px]', n.primary ? 'text-ink' : active ? 'font-medium text-pine-deep' : 'text-mute');
                }}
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
