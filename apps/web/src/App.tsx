import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { RequireAuth } from './components/RequireAuth';
import { PageLoader } from './components/PageLoader';

// route-level code splitting
const Landing = lazy(() => import('./pages/Landing'));
const SignIn = lazy(() => import('./pages/SignIn'));
const SignUp = lazy(() => import('./pages/SignUp'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const MonitorDetail = lazy(() => import('./pages/MonitorDetail'));
const StatusPageEditor = lazy(() => import('./pages/StatusPageEditor'));
const PublicStatusPage = lazy(() => import('./pages/PublicStatusPage'));
const NotFound = lazy(() => import('./pages/NotFound'));

export function App() {
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <div className="bg-decor" aria-hidden="true" />
      <div className="bg-noise" aria-hidden="true" />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/signin" element={<SignIn />} />
          <Route path="/signup" element={<SignUp />} />
          <Route path="/s/:slug" element={<PublicStatusPage />} />
          <Route path="/app" element={<RequireAuth />}>
            <Route element={<AppShell />}>
              <Route index element={<Dashboard />} />
              <Route path="monitors/:id" element={<MonitorDetail />} />
              <Route path="status-page" element={<StatusPageEditor />} />
              <Route path="*" element={<NotFound inApp />} />
            </Route>
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </>
  );
}
