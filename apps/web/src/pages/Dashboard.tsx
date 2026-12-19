import { useMemo, useState } from 'react';
import { EmptyIllustration } from '../components/EmptyIllustration';
import { Icon } from '../components/Icon';
import { MonitorCard, MonitorCardSkeleton } from '../components/MonitorCard';
import { MonitorFormDialog } from '../components/MonitorFormDialog';
import { Button, ErrorState } from '../components/ui';
import { useMonitors } from '../hooks/queries';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useNow } from '../hooks/useNow';
import { formatMs, formatPercent, timeAgo } from '../lib/format';
import { bannerFor, computeOverall } from '../lib/status';

export default function Dashboard() {
  useDocumentTitle('Monitors');
  const q = useMonitors();
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const [prefill, setPrefill] = useState<{ name: string; url: string } | undefined>();

  const monitors = q.data;
  const stats = useMemo(() => {
    const list = monitors ?? [];
    const up = list.filter((m) => m.status === 'up').length;
    const down = list.filter((m) => m.status === 'down').length;
    const paused = list.filter((m) => m.status === 'paused').length;
    const pending = list.filter((m) => m.status === 'pending').length;
    const ups = list.filter((m) => m.uptime24h != null);
    const avgUptime = ups.length ? ups.reduce((a, m) => a + (m.uptime24h as number), 0) / ups.length : null;
    const rs = list.filter((m) => m.status === 'up' && m.lastResponseMs != null);
    const avgMs = rs.length ? rs.reduce((a, m) => a + (m.lastResponseMs as number), 0) / rs.length : null;
    return { up, down, paused, pending, avgUptime, avgMs, overall: computeOverall(list.map((m) => m.status)) };
  }, [monitors]);

  const openAdd = (p?: { name: string; url: string }) => {
    setPrefill(p);
    setAdding(true);
  };
  const banner = bannerFor(stats.overall);

  return (
    <div className="dash">
      <div className="page-head">
        <div>
          <h1>Monitors</h1>
          <p className="muted live-line">
            <span className="live-dot" aria-hidden="true" />
            Live · refreshes every 15 s{q.dataUpdatedAt ? ` · updated ${timeAgo(new Date(q.dataUpdatedAt).toISOString(), now)}` : ''}
          </p>
        </div>
        {monitors && monitors.length > 0 && (
          <Button variant="primary" icon="plus" onClick={() => openAdd()}>
            Add monitor
          </Button>
        )}
      </div>

      {q.isError && !monitors && <ErrorState title="Could not load your monitors" message="The server did not answer. We will keep trying." onRetry={() => void q.refetch()} />}

      {monitors && monitors.length > 0 && (
        <section className={`overview overview-${banner.tone}`} aria-label="Summary">
          <div className="overview-main">
            <span className="overview-icon">
              <Icon name={banner.tone === 'up' ? 'check' : 'alert'} size={22} />
            </span>
            <div>
              <p className="overview-title num">
                <strong>{stats.up}</strong> up
                <span className="sep">·</span>
                <strong className={stats.down ? 'text-down' : ''}>{stats.down}</strong> down
                {stats.paused > 0 && (
                  <>
                    <span className="sep">·</span>
                    <strong>{stats.paused}</strong> paused
                  </>
                )}
              </p>
              <p className="muted small">{banner.label}</p>
            </div>
          </div>
          <dl className="overview-stats">
            <div>
              <dt>Avg uptime 24h</dt>
              <dd className="num">{formatPercent(stats.avgUptime)}</dd>
            </div>
            <div>
              <dt>Avg response</dt>
              <dd className="num">{formatMs(stats.avgMs)}</dd>
            </div>
            <div>
              <dt>Monitors</dt>
              <dd className="num">
                {monitors.length}
                <span className="faint">/20</span>
              </dd>
            </div>
          </dl>
        </section>
      )}

      {q.isPending && (
        <div className="grid-cards" aria-busy="true" aria-label="Loading monitors">
          {Array.from({ length: 6 }, (_, i) => (
            <MonitorCardSkeleton key={i} />
          ))}
        </div>
      )}

      {monitors && monitors.length === 0 && (
        <div className="empty fade-up">
          <EmptyIllustration />
          <h2>Nothing to watch yet</h2>
          <p className="muted">Add the first website or API you care about. PulseWatch checks it on a schedule and shows uptime, response time and incidents here.</p>
          <div className="empty-actions">
            <Button variant="primary" size="lg" icon="plus" onClick={() => openAdd()}>
              Add your first monitor
            </Button>
            <Button variant="ghost" size="lg" onClick={() => openAdd({ name: 'Example', url: 'https://example.com' })}>
              Try with example.com
            </Button>
          </div>
        </div>
      )}

      {monitors && monitors.length > 0 && (
        <ul className="grid-cards" aria-label="Your monitors">
          {monitors.map((m) => (
            <li key={m.id}>
              <MonitorCard monitor={m} />
            </li>
          ))}
        </ul>
      )}

      <MonitorFormDialog open={adding} onClose={() => setAdding(false)} prefill={prefill} />
    </div>
  );
}
