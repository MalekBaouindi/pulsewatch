import { Link } from 'react-router-dom';
import { Heartbeat } from '../components/Hero';
import { Logo } from '../components/Logo';
import { ThemeToggle } from '../components/ThemeToggle';
import { Button } from '../components/ui';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

export default function NotFound({ inApp = false, statusPage = false }: { inApp?: boolean; statusPage?: boolean }) {
  useDocumentTitle(statusPage ? 'Status page not found' : 'Page not found');
  const body = (
    <div className="notfound fade-up">
      <p className="notfound-code grad-text num" aria-hidden="true">
        404
      </p>
      <Heartbeat tone="down" />
      <h1>{statusPage ? 'This status page does not exist' : 'We lost the signal'}</h1>
      <p className="muted">
        {statusPage ? 'The address may be misspelled, or the owner has not published it yet.' : 'The page you are looking for is not here. It may have moved or never existed.'}
      </p>
      <div className="notfound-actions">
        <Link to={inApp ? '/app' : '/'}>
          <Button variant="primary">{inApp ? 'Back to dashboard' : 'Go home'}</Button>
        </Link>
        {!inApp && (
          <Link to="/s/demo">
            <Button variant="secondary">See a demo status page</Button>
          </Link>
        )}
      </div>
    </div>
  );
  if (inApp) return body;
  return (
    <div className="plain-page">
      <header className="plain-head container">
        <Logo />
        <ThemeToggle />
      </header>
      <main id="main" className="container" tabIndex={-1}>
        {body}
      </main>
    </div>
  );
}
