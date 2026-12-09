import { StrictMode, Suspense, lazy, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, Outlet, RouterProvider, ScrollRestoration, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import './social.css';
import { HomePage } from '@/pages/HomePage';
import { apiOrNull } from '@/lib/api';
import { trackPage } from '@/lib/analytics/tracker';
import { routePattern } from '@/lib/analytics/route';
import { useDefaultTitle } from '@/lib/seo/title';
import { useAuth } from '@/stores/auth';
import { AppShell } from '@/components/layout/AppShell';
import { RequireAuth } from '@/components/layout/RequireAuth';
import { Toaster } from '@/components/layout/Toaster';
import { LoadingBlock } from '@/components/ui';
import { LoginPage, SignupPage } from '@/pages/AuthPages';
import { ProfilePage } from '@/pages/ProfilePage';
import { DiscoveryPage } from '@/pages/DiscoveryPage';
import { MyReviewsPage, PrivacyPage, ProfileEditPage } from '@/pages/ProfileSettingsPages';
import { PublicSaunaPage } from '@/pages/PublicSaunaPage';
import { ComparePage, PublicationPage } from '@/pages/PublicationPage';
import { NewSaunaPage } from '@/pages/NewSaunaPage';
import { VisitFormPage } from '@/pages/VisitFormPage';
import { MyMapPage } from '@/pages/MyMapPage';
import { MyPlacePage } from '@/pages/MyPlacePage';
import { CollectionEntry, CollectionPage } from '@/pages/CollectionPage';
import { CalendarPage } from '@/pages/CalendarPage';
import { ImportPage } from '@/pages/ImportPage';
import { LocatePlacesPage } from '@/pages/LocatePlacesPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { MyHomePage } from '@/pages/MyHomePage';
import { EditorNewPage } from '@/pages/EditorNewPage';
import { AdminIllustrations } from '@/pages/AdminIllustrations';
import { AdminPlacePage, AdminPlacesPage, PlaceEditPage } from '@/pages/AdminPlacePage';
import { AdminReportsPage } from '@/pages/AdminReportsPage';
import { NotFoundPage, SetupRequiredPage } from '@/pages/MiscPages';
import { TopicPage } from '@/pages/TopicPage';
import './desktop.css';

const EditorPage = lazy(() => import('@/pages/EditorPage').then((m) => ({ default: m.EditorPage })));
const AdminAnalyticsPage = lazy(() => import('@/pages/AdminAnalyticsPage').then((m) => ({ default: m.AdminAnalyticsPage })));
const StatisticsPage = lazy(() => import('@/pages/StatisticsPage').then((m) => ({ default: m.StatisticsPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
});

function AuthBootstrap({ children }: { children: ReactNode }) {
  const set = useAuth((s) => s.set);
  useEffect(() => {
    if (!apiOrNull) return;
    let alive = true;
    let lastId: string | null | undefined;
    apiOrNull
      .getUser()
      .then((u) => {
        if (!alive) return;
        if (lastId === undefined) lastId = u?.id ?? null;
        set(u);
      })
      .catch(() => alive && set(null));
    const off = apiOrNull.onAuthChange((u) => {
      const id = u?.id ?? null;
      // 계정이 바뀌거나 로그아웃하면 이전 사용자의 캐시(개인·공개 미리보기 포함)를 모두 비웁니다.
      if (lastId !== undefined && lastId !== id) queryClient.clear();
      lastId = id;
      set(u);
    });
    return () => {
      alive = false;
      off();
    };
  }, [set]);
  return <>{children}</>;
}

/** 전국한탕(/explore)은 홈으로 통합되었습니다. 기존 링크의 검색 조건은 그대로 넘깁니다. */
function ExploreRedirect() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: '/', search }} replace />;
}

const lazyPage = (node: ReactNode) => <Suspense fallback={<LoadingBlock className="h-full" />}>{node}</Suspense>;
const auth = (node: ReactNode) => <RequireAuth>{node}</RequireAuth>;

/** 화면 이동마다 화면 패턴 1건(page_view). 주소의 ID·쿼리는 남기지 않습니다. */
function PageTracker() {
  const { pathname } = useLocation();
  useDefaultTitle(pathname);
  useEffect(() => {
    const route = routePattern(pathname);
    if (route) trackPage(route);
  }, [pathname]);
  return null;
}

function Root() {
  return (
    <>
      <ScrollRestoration />
      <PageTracker />
      <Outlet />
    </>
  );
}

const router = createBrowserRouter([
  {
    element: <Root />,
    children: [
      // Full-screen editor (outside the app shell)
      { path: '/editor/:planId', element: auth(lazyPage(<EditorPage />)) },
      {
        element: <AppShell />,
        children: [
          { path: '/', element: <HomePage /> },
          { path: '/explore', element: <ExploreRedirect /> },
          { path: '/discover', element: <DiscoveryPage /> },
          { path: '/users/:username', element: <ProfilePage /> },
          { path: '/explore/saunas/:saunaId', element: <PublicSaunaPage /> },
          { path: '/explore/saunas/:saunaId/compare', element: <ComparePage /> },
          { path: '/explore/saunas/:saunaId/edit', element: auth(<PlaceEditPage />) },
          { path: '/explore/plans/:publicationId', element: <PublicationPage /> },
          { path: '/explore/area/:region', element: <TopicPage /> },
          { path: '/explore/area/:region/:feature', element: <TopicPage /> },
          { path: '/explore/feature/:feature', element: <TopicPage /> },
          { path: '/auth/login', element: <LoginPage /> },
          { path: '/auth/signup', element: <SignupPage /> },
          { path: '/my', element: auth(<MyHomePage />) },
          { path: '/my/map', element: auth(<MyMapPage />) },
          { path: '/my/saunas/:userPlaceId', element: auth(<MyPlacePage />) },
          { path: '/my/collection', element: <CollectionEntry /> },
          { path: '/my/wishlist', element: auth(<CollectionPage initialTab="wishlist" />) },
          { path: '/my/plans', element: auth(<CollectionPage initialTab="plans" />) },
          { path: '/my/calendar', element: auth(<CalendarPage />) },
          { path: '/my/statistics', element: auth(lazyPage(<StatisticsPage />)) },
          { path: '/my/settings', element: auth(<SettingsPage />) },
          { path: '/my/profile', element: auth(<ProfileEditPage />) },
          { path: '/my/privacy', element: auth(<PrivacyPage />) },
          { path: '/my/reviews', element: auth(<MyReviewsPage />) },
          { path: '/my/import', element: auth(<ImportPage />) },
          { path: '/my/locations', element: auth(<LocatePlacesPage />) },
          { path: '/visits/new', element: auth(<VisitFormPage />) },
          { path: '/visits/:visitId/edit', element: auth(<VisitFormPage />) },
          { path: '/editor/new', element: auth(<EditorNewPage />) },
          { path: '/saunas/new', element: auth(<NewSaunaPage />) },
          { path: '/admin/illustrations', element: auth(<AdminIllustrations />) },
          { path: '/admin/reports', element: auth(<AdminReportsPage />) },
          { path: '/admin/analytics', element: auth(lazyPage(<AdminAnalyticsPage />)) },
          { path: '/admin/places', element: auth(<AdminPlacesPage />) },
          { path: '/admin/places/:saunaId', element: auth(<AdminPlacePage />) },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);

const root = createRoot(document.getElementById('root')!);
root.render(
  <StrictMode>
    {apiOrNull ? (
      <QueryClientProvider client={queryClient}>
        <AuthBootstrap>
          <RouterProvider router={router} />
        </AuthBootstrap>
        <Toaster />
      </QueryClientProvider>
    ) : (
      <SetupRequiredPage />
    )}
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* offline support is optional */
    });
  });
}
