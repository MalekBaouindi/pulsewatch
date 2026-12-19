import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useMe } from '../hooks/queries';
import { PageLoader } from './PageLoader';
import { ErrorState } from './ui';

/** Guards /app routes: GET /api/auth/me on load, redirect to /signin on 401. */
export function RequireAuth() {
  const me = useMe();
  const loc = useLocation();
  if (me.isPending) return <PageLoader />;
  if (me.isError) return <ErrorState title="Cannot reach the server" message="We could not check your session. Check your connection and try again." onRetry={() => void me.refetch()} />;
  if (!me.data) return <Navigate to="/signin" replace state={{ from: loc.pathname }} />;
  return <Outlet />;
}
