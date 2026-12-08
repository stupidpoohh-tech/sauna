import { NavLink, Outlet, useLocation } from 'react-router';
import { BarChart3, CalendarDays, Compass, Download, LayoutGrid, Map as MapIcon, Plus, Settings, Shield, SquareDashed, User } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { config } from '@/lib/config';
import { useAuth } from '@/stores/auth';
import { cn } from '@/lib/cn';

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <svg viewBox="0 0 24 24" className="size-6" aria-hidden>
        <rect x="2.5" y="2.5" width="19" height="19" rx="2" fill="none" stroke="#304F46" strokeWidth="1.4" />
        <circle cx="9" cy="10" r="4.2" fill="#C6DFEA" stroke="#426C61" strokeWidth="1.1" />
        <rect x="13.5" y="12.5" width="6" height="7" fill="#DECCB0" stroke="#426C61" strokeWidth="1.1" />
      </svg>
      <span className="display text-[17px] tracking-[0.12em] text-ink">SAUNA ATLAS</span>
    </span>
  );
}

const MAIN_NAV = [
  { to: '/explore', label: '탐색', icon: Compass },
  { to: '/my/map', label: '나의 지도', icon: MapIcon },
  { to: '/visits/new', label: '기록 추가', icon: Plus, primary: true },
  { to: '/my/collection', label: '컬렉션', icon: LayoutGrid },
  { to: '/my', label: 'MY', icon: User, end: true },
];

const MY_SUB = [
  { to: '/my/calendar', label: '방문 캘린더', icon: CalendarDays },
  { to: '/my/statistics', label: '방문 통계', icon: BarChart3 },
  { to: '/my/plans', label: '나의 평면도', icon: SquareDashed },
  { to: '/my/import', label: '데이터 가져오기', icon: Download },
  { to: '/my/settings', label: '설정', icon: Settings },
];

function useIsAdmin() {
  const user = useAuth((s) => s.user);
  return useQuery({ queryKey: ['isAdmin', user?.id], queryFn: () => api.isAdmin(), enabled: Boolean(user) && api.mode === 'supabase', staleTime: 300_000 }).data;
}

export function ModeBanner() {
  if (config.mode !== 'local') return null;
  return (
    <div className="border-b border-wood/70 bg-[#faf5ec] px-4 py-1.5 text-center text-[12px] text-[#6b5638]" data-testid="local-mode-banner">
      로컬 체험 모드 · 서버(Supabase)가 연결되지 않아 이 브라우저에만 저장되며 다른 사용자와 공유되지 않습니다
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
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-surface lg:flex">
        <div className="px-5 pt-6 pb-5">
          <NavLink to="/explore" aria-label="SAUNA ATLAS 홈">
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
                  n.primary ? 'my-2 bg-pine font-medium text-white hover:bg-pine-deep' : isActive || (n.to === '/my' && myActive && location.pathname === '/my') ? 'bg-pine-soft font-medium text-pine-deep' : 'text-ink hover:bg-ink/5',
                )
              }
            >
              <n.icon className="size-[18px]" strokeWidth={1.75} />
              {n.primary ? '방문 기록 추가' : n.label}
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
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ModeBanner />
        <main className="min-h-0 flex-1 overflow-y-auto pb-nav lg:pb-0" id="main">
          <Outlet />
        </main>
      </div>

      {/* mobile bottom nav */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/97 backdrop-blur lg:hidden" aria-label="주 메뉴">
        <ul className="mx-auto grid h-16 max-w-lg grid-cols-5">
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
                  <span className="grid size-11 place-items-center rounded-full bg-pine text-white shadow-float">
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
