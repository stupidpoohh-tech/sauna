import { StrictMode, Suspense, lazy, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Outlet, RouterProvider, ScrollRestoration } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { HomePage } from '@/pages/HomePage';
import { apiOrNull } from '@/lib/api';
import { useAuth } from '@/stores/auth';
import { AppShell } from '@/components/layout/AppShell';
import { RequireAuth } from '@/components/layout/RequireAuth';
import { Toaster } from '@/components/layout/Toaster';
import { LoadingBlock } from '@/components/ui';
import { LoginPage, SignupPage } from '@/pages/AuthPages';
import { ExplorePage } from '@/pages/ExplorePage';
import { PublicSaunaPage } from '@/pages/PublicSaunaPage';
import { ComparePage, PublicationPage } from '@/pages/PublicationPage';
import { NewSaunaPage } from '@/pages/NewSaunaPage';
import { VisitFormPage } from '@/pages/VisitFormPage';
import { MyMapPage } from '@/pages/MyMapPage';
import { MyPlacePage } from '@/pages/MyPlacePage';
import { CollectionPage } from '@/pages/CollectionPage';
import { CalendarPage } from '@/pages/CalendarPage';
import { ImportPage } from '@/pages/ImportPage';
import { LocatePlacesPage } from '@/pages/LocatePlacesPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { MyHomePage } from '@/pages/MyHomePage';
import { EditorNewPage } from '@/pages/EditorNewPage';
import { AdminIllustrations } from '@/pages/AdminIllustrations';
import { AdminReportsPage } from '@/pages/AdminReportsPage';
import { NotFoundPage, SetupRequiredPage } from '@/pages/MiscPages';

const EditorPage = lazy(() => import('@/pages/EditorPage').then((m) => ({ default: m.EditorPage })));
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
    apiOrNull
      .getUser()
      .then((u) => alive && set(u))
      .catch(() => alive && set(null));
    const off = apiOrNull.onAuthChange((u) => {
      set(u);
      if (!u) queryClient.removeQueries({ queryKey: ['my'] });
    });
    return () => {
      alive = false;
      off();
    };
  }, [set]);
  return <>{children}</>;
}

const lazyPage = (node: ReactNode) => <Suspense fallback={<LoadingBlock className="h-full" />}>{node}</Suspense>;
const auth = (node: ReactNode) => <RequireAuth>{node}</RequireAuth>;

function Root() {
  return (
    <>
      <ScrollRestoration />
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
          { path: '/explore', element: <ExplorePage /> },
          { path: '/explore/saunas/:saunaId', element: <PublicSaunaPage /> },
          { path: '/explore/saunas/:saunaId/compare', element: <ComparePage /> },
          { path: '/explore/plans/:publicationId', element: <PublicationPage /> },
          { path: '/auth/login', element: <LoginPage /> },
          { path: '/auth/signup', element: <SignupPage /> },
          { path: '/my', element: auth(<MyHomePage />) },
          { path: '/my/map', element: auth(<MyMapPage />) },
          { path: '/my/saunas/:userPlaceId', element: auth(<MyPlacePage />) },
          { path: '/my/collection', element: auth(<CollectionPage />) },
          { path: '/my/wishlist', element: auth(<CollectionPage initialTab="wishlist" />) },
          { path: '/my/plans', element: auth(<CollectionPage initialTab="plans" />) },
          { path: '/my/calendar', element: auth(<CalendarPage />) },
          { path: '/my/statistics', element: auth(lazyPage(<StatisticsPage />)) },
          { path: '/my/settings', element: auth(<SettingsPage />) },
          { path: '/my/import', element: auth(<ImportPage />) },
          { path: '/my/locations', element: auth(<LocatePlacesPage />) },
          { path: '/visits/new', element: auth(<VisitFormPage />) },
          { path: '/visits/:visitId/edit', element: auth(<VisitFormPage />) },
          { path: '/editor/new', element: auth(<EditorNewPage />) },
          { path: '/saunas/new', element: auth(<NewSaunaPage />) },
          { path: '/admin/illustrations', element: auth(<AdminIllustrations />) },
          { path: '/admin/reports', element: auth(<AdminReportsPage />) },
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
