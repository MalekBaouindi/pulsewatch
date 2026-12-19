import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuthMutations, useMe } from '../hooks/queries';
import { Icon } from './Icon';
import { Logo } from './Logo';
import { ThemeToggle } from './ThemeToggle';
import { useToast } from './Toast';
import { isMock } from '../api';

export function AppShell() {
  const me = useMe();
  const { logout } = useAuthMutations();
  const navigate = useNavigate();
  const toast = useToast();

  const signOut = () =>
    logout.mutate(undefined, {
      onSettled: () => {
        toast.info('Signed out.');
        navigate('/', { replace: true });
      },
    });

  return (
    <div className="shell">
      <header className="shell-head">
        <div className="container shell-bar">
          <Logo to="/app" />
          <nav aria-label="Main" className="shell-nav">
            <NavLink to="/app" end>
              <Icon name="activity" size={16} />
              <span>Monitors</span>
            </NavLink>
            <NavLink to="/app/status-page">
              <Icon name="globe" size={16} />
              <span>Status page</span>
            </NavLink>
          </nav>
          <div className="shell-right">
            {isMock && <span className="pill pill-mock" title="Running on in-browser fixture data (VITE_MOCK=1)">Demo data</span>}
            <ThemeToggle />
            <span className="shell-user truncate" title={me.data?.email}>
              {me.data?.email}
            </span>
            <button type="button" className="icon-btn" onClick={signOut} aria-label="Sign out" title="Sign out">
              <Icon name="logout" />
            </button>
          </div>
        </div>
      </header>
      <main id="main" className="container shell-main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
