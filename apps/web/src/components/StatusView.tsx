import { Link } from 'react-router-dom';
import type { PublicStatus } from '../api/types';
import { useNow } from '../hooks/useNow';
import { formatDateTime, formatDuration, formatPercent, timeAgo } from '../lib/format';
import { bannerFor } from '../lib/status';
import { Icon } from './Icon';
import { LogoMark } from './Logo';
import { UptimeStrip } from './UptimeStrip';

const serviceLabel = { up: 'Operational', down: 'Down', pending: 'Pending' } as const;

/** The public status page. The editor preview renders this exact component. */
export function StatusView({ data, preview = false }: { data: PublicStatus; preview?: boolean }) {
  const now = useNow();
  const banner = bannerFor(data.overall);
  const Title = preview ? 'h2' : 'h1';
  const Sub = preview ? 'h3' : 'h2';
  const bannerIcon = banner.tone === 'up' ? 'check' : 'alert';

  return (
    <div className="sv">
      <header className="sv-head">
        <Title className="sv-title">{data.title || 'Untitled status page'}</Title>
        {data.description && <p className="muted">{data.description}</p>}
      </header>

      <div className={`sv-banner sv-banner-${banner.tone}`} role="status">
        <span className="sv-banner-icon">
          <Icon name={bannerIcon} size={20} />
        </span>
        <div>
          <p className="sv-banner-title">{banner.label}</p>
          <p className="sv-banner-sub">{banner.detail}</p>
        </div>
        <span className="sv-banner-time faint num">{preview ? 'Live preview' : `Updated ${timeAgo(data.generatedAt, now)}`}</span>
      </div>

      <section className="card sv-services" aria-label="Services">
        {data.monitors.length === 0 ? (
          <p className="muted sv-empty">No services are shown on this page yet.</p>
        ) : (
          <ul>
            {data.monitors.map((m) => (
              <li key={m.name} className="sv-service">
                <div className="sv-service-head">
                  <Sub className="sv-svc-name">{m.name}</Sub>
                  <span className={`sv-state sv-state-${m.status}`}>
                    <i aria-hidden="true" />
                    {serviceLabel[m.status]}
                  </span>
                </div>
                <UptimeStrip days={m.daily} label={`${m.name} daily uptime`} />
                <div className="sv-service-foot faint small">
                  <span>{m.daily.length} days ago</span>
                  <span className="sv-uptime num">{formatPercent(m.uptime90d)} uptime</span>
                  <span>Today</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="sv-incidents" className="sv-incidents">
        <Sub id="sv-incidents" className="sv-inc-title">Recent incidents</Sub>
        {data.incidents.length === 0 ? (
          <p className="card sv-empty muted">
            <Icon name="check" size={16} /> No incidents in the last 14 days.
          </p>
        ) : (
          <ul className="card sv-incident-list">
            {data.incidents.map((i) => {
              const dur = i.resolvedAt ? formatDuration((new Date(i.resolvedAt).getTime() - new Date(i.startedAt).getTime()) / 1000) : null;
              return (
                <li key={`${i.monitorName}-${i.startedAt}`} className="sv-incident">
                  <span className={i.resolvedAt ? 'sv-inc-dot resolved' : 'sv-inc-dot'} aria-hidden="true" />
                  <div>
                    <p>
                      <strong>{i.monitorName}</strong> <span className="muted">· {i.reason}</span>
                    </p>
                    <p className="faint small num">
                      {formatDateTime(i.startedAt)}
                      {dur ? ` · resolved after ${dur}` : ' · ongoing'}
                    </p>
                  </div>
                  <span className={i.resolvedAt ? 'pill pill-up' : 'pill pill-down'}>{i.resolvedAt ? 'Resolved' : 'Ongoing'}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <footer className="sv-foot">
        {preview ? (
          <span className="faint small">
            <LogoMark size={16} /> Powered by PulseWatch
          </span>
        ) : (
          <Link to="/" className="sv-powered">
            <LogoMark size={18} /> Powered by <strong>PulseWatch</strong>
          </Link>
        )}
      </footer>
    </div>
  );
}
