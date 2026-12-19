import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Heartbeat, LiveCard, PulseRings } from '../components/Hero';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { Logo } from '../components/Logo';
import { ThemeToggle } from '../components/ThemeToggle';
import { useMe } from '../hooks/queries';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { REPO_URL } from '../config';

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: 'activity', title: 'Uptime monitoring', text: 'Check any website or API every 1, 5, 10 or 30 minutes. Two consecutive failures open an incident, the first success closes it, with the exact duration.' },
  { icon: 'globe', title: 'Public status pages', text: 'Publish a fast, clean page at /s/your-name with a clear banner, a 90-day strip per service and recent incidents. No sign-in for your visitors.' },
  { icon: 'chart', title: 'History that tells a story', text: 'Response-time charts for 24 hours, 7 and 30 days, outage windows highlighted, and a daily uptime strip so patterns are obvious at a glance.' },
  { icon: 'code', title: 'Open source, self-hostable', text: 'One docker compose up gives you the API, worker, web app, Postgres, Prometheus and Grafana. Your data stays on your machine.' },
  { icon: 'shield', title: 'Security-minded by default', text: 'SSRF-safe outbound checks that re-validate DNS and every redirect, Argon2 password hashing, httpOnly SameSite sessions and rate limits.' },
  { icon: 'server', title: 'Observable itself', text: 'A service that watches others must be watchable: structured JSON logs, a Prometheus /metrics endpoint and a health check that probes the database.' },
];

const STEPS = [
  { n: '1', title: 'Add a URL', text: 'Name it, paste the address, pick how often to check. Private networks are refused.' },
  { n: '2', title: 'Watch it live', text: 'Status, uptime, response time and a sparkline per monitor, refreshed every 15 seconds.' },
  { n: '3', title: 'Share the page', text: 'Choose which services to show, set a title and publish. Your users get the truth in one link.' },
];

const COMPOSE = `git clone ${REPO_URL}
cd pulsewatch
docker compose up`;

export default function Landing() {
  useDocumentTitle(null);
  const me = useMe();
  const signedIn = !!me.data;
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(COMPOSE);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="landing">
      <header className="lp-nav">
        <div className="container lp-nav-bar">
          <Logo />
          <nav aria-label="Primary" className="lp-links">
            <a href="#features">Features</a>
            <a href="#how">How it works</a>
            <a href="#self-host">Self-host</a>
            <Link to="/s/demo">Live demo</Link>
          </nav>
          <div className="lp-nav-right">
            <ThemeToggle />
            {signedIn ? (
              <Link to="/app" className="btn btn-primary btn-sm">
                Open dashboard
              </Link>
            ) : (
              <>
                <Link to="/signin" className="btn btn-ghost btn-sm lp-signin">
                  Sign in
                </Link>
                <Link to="/signup" className="btn btn-primary btn-sm">
                  Get started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        <section className="hero container">
          <div className="hero-copy">
            <p className="eyebrow fade-up">
              <span className="eyebrow-dot" /> Open source · Self-hostable · Free
            </p>
            <h1 className="fade-up" style={{ animationDelay: '60ms' }}>
              Know before your <span className="grad-text">users do.</span>
            </h1>
            <p className="hero-sub fade-up" style={{ animationDelay: '120ms' }}>
              PulseWatch watches your websites and APIs around the clock, records every response, and gives you a beautiful public status page to share. Set it up in under two minutes.
            </p>
            <div className="hero-cta fade-up" style={{ animationDelay: '180ms' }}>
              <Link to={signedIn ? '/app' : '/signup'} className="btn btn-primary btn-lg">
                {signedIn ? 'Open your dashboard' : 'Start monitoring free'} <Icon name="chevronRight" size={18} />
              </Link>
              <Link to="/s/demo" className="btn btn-secondary btn-lg">
                <Icon name="globe" size={18} /> See a live status page
              </Link>
            </div>
            <ul className="hero-points fade-up" style={{ animationDelay: '240ms' }}>
              <li>
                <Icon name="check" size={15} /> No credit card
              </li>
              <li>
                <Icon name="check" size={15} /> 20 monitors per account
              </li>
              <li>
                <Icon name="check" size={15} /> Open source
              </li>
            </ul>
          </div>

          <div className="hero-visual fade-up" style={{ animationDelay: '140ms' }}>
            <PulseRings />
            <LiveCard />
          </div>
        </section>

        <section className="lp-band" aria-label="At a glance">
          <div className="container band-grid">
            <div>
              <p className="band-num grad-text num">1 min</p>
              <p className="muted small">fastest check interval</p>
            </div>
            <div>
              <p className="band-num grad-text num">90 days</p>
              <p className="muted small">of daily uptime history</p>
            </div>
            <div>
              <p className="band-num grad-text num">0 sign-ins</p>
              <p className="muted small">for people reading your status page</p>
            </div>
            <div>
              <p className="band-num grad-text num">1 command</p>
              <p className="muted small">to run the whole stack</p>
            </div>
          </div>
        </section>

        <section id="features" className="lp-section container">
          <div className="section-head">
            <p className="eyebrow">Features</p>
            <h2>Everything you need, nothing you do not</h2>
            <p className="muted">A focused tool built like production software: contract-first API, tested logic, accessible UI.</p>
          </div>
          <ul className="feature-grid">
            {FEATURES.map((f) => (
              <li key={f.title} className="feature">
                <span className="feature-icon">
                  <Icon name={f.icon} size={22} />
                </span>
                <h3>{f.title}</h3>
                <p className="muted">{f.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section id="how" className="lp-section container">
          <div className="section-head">
            <p className="eyebrow">How it works</p>
            <h2>From URL to status page in three moves</h2>
          </div>
          <ol className="steps">
            {STEPS.map((s) => (
              <li key={s.n} className="step">
                <span className="step-n num">{s.n}</span>
                <h3>{s.title}</h3>
                <p className="muted">{s.text}</p>
              </li>
            ))}
          </ol>
          <Heartbeat />
        </section>

        <section id="self-host" className="lp-section container selfhost">
          <div>
            <p className="eyebrow">Self-host</p>
            <h2>Your monitors, your server</h2>
            <p className="muted">
              The same images run anywhere: laptop, VPS, Kubernetes. Containers are non-root, config comes from environment variables, and CI scans every build with CodeQL, Trivy and a secret scanner.
            </p>
            <ul className="check-list">
              <li>
                <Icon name="check" size={16} /> Postgres, API, worker, web, Prometheus and Grafana
              </li>
              <li>
                <Icon name="check" size={16} /> Horizontally scalable workers (SKIP LOCKED)
              </li>
              <li>
                <Icon name="check" size={16} /> Ready-made Grafana dashboard
              </li>
            </ul>
          </div>
          <div className="terminal" role="group" aria-label="Quick start commands">
            <div className="terminal-bar">
              <span className="preview-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className="faint small">bash</span>
              <button type="button" className="link-btn" onClick={() => void copy()}>
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre>
              <code>
                {COMPOSE.split('\n').map((l) => (
                  <span key={l} className="term-line">
                    <span className="term-prompt" aria-hidden="true">
                      $
                    </span>
                    {l}
                  </span>
                ))}
                <span className="term-out">✔ stack is up: web, api, worker, postgres</span>
              </code>
            </pre>
          </div>
        </section>

        <section className="lp-section container">
          <div className="cta">
            <PulseRings />
            <h2>Stop finding out from your users</h2>
            <p className="muted">Create an account, add your first monitor, and see the first check land within a minute.</p>
            <div className="hero-cta center-cta">
              <Link to={signedIn ? '/app' : '/signup'} className="btn btn-primary btn-lg">
                {signedIn ? 'Open your dashboard' : 'Create a free account'}
              </Link>
              <Link to="/s/demo" className="btn btn-secondary btn-lg">
                View the demo page
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-foot">
        <div className="container lp-foot-bar">
          <Logo />
          <p className="faint small">PulseWatch is open source software. Built with React, Fastify and PostgreSQL.</p>
          <nav aria-label="Footer" className="lp-links">
            <Link to="/s/demo">Demo</Link>
            <Link to="/signin">Sign in</Link>
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
              <Icon name="github" size={15} /> GitHub<span className="sr-only"> (opens in a new tab)</span>
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
