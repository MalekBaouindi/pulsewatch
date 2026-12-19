import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from './Icon';
import { Logo } from './Logo';
import { ThemeToggle } from './ThemeToggle';
import { PulseRings } from './Hero';

export function AuthLayout({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-main">
        <div className="auth-top">
          <Logo />
          <ThemeToggle />
        </div>
        <main id="main" className="auth-card fade-up" tabIndex={-1}>
          <h1>{title}</h1>
          <p className="muted auth-sub">{subtitle}</p>
          {children}
          <p className="auth-foot muted">{footer}</p>
        </main>
        <p className="auth-legal faint small">
          Open source and self-hostable. <Link to="/s/demo">See a live status page</Link>
        </p>
      </div>
      <aside className="auth-side" aria-hidden="true">
        <PulseRings />
        <div className="auth-quote">
          <div className="auth-quote-ico">
            <Icon name="activity" size={22} />
          </div>
          <p>Checks every minute, history for 90 days, and a status page your users will actually like.</p>
          <ul>
            <li>
              <Icon name="check" size={16} /> SSRF-safe outbound checks
            </li>
            <li>
              <Icon name="check" size={16} /> Argon2 password hashing, httpOnly sessions
            </li>
            <li>
              <Icon name="check" size={16} /> Prometheus metrics built in
            </li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
