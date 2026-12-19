import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../api';
import type { Range } from '../api/types';
import { AreaChart } from '../components/AreaChart';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { MonitorFormDialog } from '../components/MonitorFormDialog';
import { useToast } from '../components/Toast';
import { UptimeStrip } from '../components/UptimeStrip';
import { Button, Card, ErrorState, Segmented, Skeleton, StatusBadge, StatusDot } from '../components/ui';
import { useDaily, useIncidents, useMonitor, useMonitorMutations, useSeries } from '../hooks/queries';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useNow } from '../hooks/useNow';
import { seriesStats } from '../lib/chart';
import { formatDateTime, formatDuration, formatInterval, formatMs, formatPercent, timeAgo } from '../lib/format';
import { averageUptime } from '../lib/status';
import NotFound from './NotFound';

const RANGES: { value: Range; label: string }[] = [
  { value: '24h', label: '24 h' },
  { value: '7d', label: '7 d' },
  { value: '30d', label: '30 d' },
];

export default function MonitorDetail() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const now = useNow();
  const q = useMonitor(id);
  const [range, setRange] = useState<Range>('24h');
  const series = useSeries(id, range);
  const daily = useDaily(id);
  const incidents = useIncidents(id);
  const { update, remove } = useMonitorMutations();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const m = q.data;
  useDocumentTitle(m?.name);

  const stats = useMemo(() => seriesStats(series.data?.points ?? []), [series.data]);
  const avg90 = useMemo(() => (daily.data ? averageUptime(daily.data) : null), [daily.data]);

  if (q.isError && q.error instanceof ApiError && q.error.status === 404) return <NotFound inApp />;
  if (q.isError && !m) return <ErrorState title="Could not load this monitor" message="Please try again." onRetry={() => void q.refetch()} />;

  if (!m) {
    return (
      <div className="detail" aria-busy="true" aria-label="Loading monitor">
        <Skeleton w={120} h={16} />
        <Skeleton h={120} r={20} className="mt" />
        <Skeleton h={320} r={20} className="mt" />
      </div>
    );
  }

  const toggle = () =>
    update.mutate(
      { id: m.id, patch: { paused: !m.paused } },
      {
        onSuccess: () => toast.success(m.paused ? `Resumed ${m.name}.` : `Paused ${m.name}.`),
        onError: () => toast.error('Could not update the monitor. Please try again.'),
      },
    );
  const doDelete = () =>
    remove.mutate(m.id, {
      onSuccess: () => {
        toast.success(`Deleted ${m.name} and its history.`);
        navigate('/app', { replace: true });
      },
      onError: () => {
        toast.error('Could not delete the monitor. Please try again.');
        setConfirming(false);
      },
    });

  const headline =
    m.status === 'up'
      ? { t: 'Operational', s: `Responding in ${formatMs(m.lastResponseMs)}` }
      : m.status === 'down'
        ? { t: 'Down', s: m.lastError ?? 'The last checks failed' }
        : m.status === 'paused'
          ? { t: 'Paused', s: 'Checks are stopped. Resume to start monitoring again.' }
          : { t: 'Waiting for the first check', s: 'This usually takes less than a minute.' };

  return (
    <div className="detail">
      <Link to="/app" className="back-link">
        <Icon name="chevronLeft" size={16} /> All monitors
      </Link>

      <header className={`dhead dhead-${m.status}`}>
        <div className="dhead-main">
          <StatusDot status={m.status} size={20} />
          <div className="dhead-text">
            <h1 className="truncate">{m.name}</h1>
            <a href={m.url} target="_blank" rel="noopener noreferrer" className="dhead-url truncate">
              {m.url} <Icon name="external" size={13} />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          </div>
        </div>
        <div className="dhead-actions">
          <Button icon="edit" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button icon={m.paused ? 'play' : 'pause'} onClick={toggle} loading={update.isPending}>
            {m.paused ? 'Resume' : 'Pause'}
          </Button>
          <Button variant="danger" icon="trash" onClick={() => setConfirming(true)}>
            Delete
          </Button>
        </div>
        <div className="dhead-status">
          <div>
            <p className={`dhead-title text-${m.status}`}>{headline.t}</p>
            <p className="muted">{headline.s}</p>
          </div>
          <StatusBadge status={m.status} />
        </div>
        <dl className="dhead-stats">
          <div>
            <dt>Uptime 24h</dt>
            <dd className="num">{formatPercent(m.uptime24h)}</dd>
          </div>
          <div>
            <dt>Response</dt>
            <dd className="num">{m.status === 'up' ? formatMs(m.lastResponseMs) : '—'}</dd>
          </div>
          <div>
            <dt>Checked</dt>
            <dd className="num">{m.lastCheckedAt ? timeAgo(m.lastCheckedAt, now) : '—'}</dd>
          </div>
          <div>
            <dt>Interval</dt>
            <dd className="num">{formatInterval(m.intervalSeconds)}</dd>
          </div>
        </dl>
      </header>

      <Card className="panel" aria-labelledby="chart-h">
        <div className="panel-head">
          <div>
            <h2 id="chart-h">Response time</h2>
            <p className="faint small">Average per bucket. Hatched areas mark failures.</p>
          </div>
          <Segmented label="Time range" value={range} onChange={setRange} options={RANGES} size="sm" />
        </div>
        <dl className="chart-stats">
          <div>
            <dt>Average</dt>
            <dd className="num">{formatMs(stats.avg)}</dd>
          </div>
          <div>
            <dt>Fastest</dt>
            <dd className="num">{formatMs(stats.min)}</dd>
          </div>
          <div>
            <dt>Slowest</dt>
            <dd className="num">{formatMs(stats.max)}</dd>
          </div>
          <div>
            <dt>p95</dt>
            <dd className="num">{formatMs(stats.p95)}</dd>
          </div>
          <div>
            <dt>Checks ok</dt>
            <dd className="num">{formatPercent(stats.okRatio == null ? null : stats.okRatio * 100)}</dd>
          </div>
        </dl>
        {series.isPending ? <Skeleton h={260} r={12} /> : series.isError ? <ErrorState title="Could not load the chart" onRetry={() => void series.refetch()} /> : <AreaChart points={series.data.points} range={range} />}
      </Card>

      <Card className="panel" aria-labelledby="strip-h">
        <div className="panel-head">
          <div>
            <h2 id="strip-h">Last 90 days</h2>
            <p className="faint small">One bar per day. Hover or use the arrow keys for details.</p>
          </div>
          <p className="big-num num">
            {formatPercent(avg90)} <span className="faint small">uptime</span>
          </p>
        </div>
        {daily.isPending ? (
          <Skeleton h={44} r={8} />
        ) : daily.isError ? (
          <ErrorState title="Could not load daily uptime" onRetry={() => void daily.refetch()} />
        ) : (
          <>
            <UptimeStrip days={daily.data} label={`${m.name} daily uptime`} />
            <div className="strip-legend faint small">
              <span>{daily.data.length} days ago</span>
              <span className="legend">
                <i className="sev-operational" /> Operational <i className="sev-degraded" /> Degraded <i className="sev-outage" /> Outage <i className="sev-nodata" /> No data
              </span>
              <span>Today</span>
            </div>
          </>
        )}
      </Card>

      <Card className="panel" aria-labelledby="inc-h">
        <div className="panel-head">
          <div>
            <h2 id="inc-h">Incidents</h2>
            <p className="faint small">Opened after 2 consecutive failed checks, closed by the first success.</p>
          </div>
        </div>
        {incidents.isPending ? (
          <Skeleton h={90} r={12} />
        ) : incidents.isError ? (
          <ErrorState title="Could not load incidents" onRetry={() => void incidents.refetch()} />
        ) : incidents.data.length === 0 ? (
          <p className="inc-empty muted">
            <Icon name="check" size={18} /> No incidents recorded. Nice and quiet.
          </p>
        ) : (
          <ol className="timeline">
            {incidents.data.map((i) => (
              <li key={i.id} className={i.resolvedAt ? 'tl-item resolved' : 'tl-item open'}>
                <span className="tl-dot" aria-hidden="true" />
                <div className="tl-body">
                  <div className="tl-top">
                    <strong>{i.reason}</strong>
                    <span className={i.resolvedAt ? 'pill pill-up' : 'pill pill-down'}>{i.resolvedAt ? 'Resolved' : 'Ongoing'}</span>
                  </div>
                  <p className="faint small num">
                    {formatDateTime(i.startedAt)}
                    {i.resolvedAt ? ` → ${formatDateTime(i.resolvedAt)}` : ' → now'} · {i.resolvedAt ? formatDuration(i.durationSeconds) : `${formatDuration((now - new Date(i.startedAt).getTime()) / 1000)} so far`}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Card>

      <MonitorFormDialog open={editing} onClose={() => setEditing(false)} monitor={m} />

      <Dialog
        open={confirming}
        onClose={() => !remove.isPending && setConfirming(false)}
        role="alertdialog"
        size="sm"
        title={`Delete ${m.name}?`}
        description="This permanently removes the monitor, its check history and incidents. It also disappears from your status page. This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)} data-autofocus>
              Keep monitor
            </Button>
            <Button variant="danger" icon="trash" loading={remove.isPending} onClick={doDelete}>
              Delete forever
            </Button>
          </>
        }
      >
        <p className="muted">
          You are about to delete <strong>{m.name}</strong> <span className="faint">({m.url})</span>.
        </p>
      </Dialog>
    </div>
  );
}
