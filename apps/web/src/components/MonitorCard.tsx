import { Link } from 'react-router-dom';
import type { Monitor } from '../api/types';
import { useMonitorMutations, useSeries } from '../hooks/queries';
import { useNow } from '../hooks/useNow';
import { formatInterval, formatMs, formatPercent, hostOf, timeAgo } from '../lib/format';
import { Sparkline } from './Sparkline';
import { useToast } from './Toast';
import { IconButton, Skeleton, StatusBadge, StatusDot } from './ui';

export function MonitorCard({ monitor: m }: { monitor: Monitor }) {
  const now = useNow();
  const toast = useToast();
  const { update } = useMonitorMutations();
  const series = useSeries(m.id, '24h');
  const values = series.data?.points.map((p) => p.ms ?? null) ?? [];

  const toggle = () =>
    update.mutate(
      { id: m.id, patch: { paused: !m.paused } },
      {
        onSuccess: () => toast.success(m.paused ? `Resumed ${m.name}.` : `Paused ${m.name}.`),
        onError: () => toast.error('Could not update the monitor. Please try again.'),
      },
    );

  return (
    <article className={`mcard mcard-${m.status}`}>
      <div className="mcard-top">
        <StatusDot status={m.status} size={12} />
        <div className="mcard-title">
          <h2 className="truncate">
            <Link to={`/app/monitors/${m.id}`} className="mcard-link">
              {m.name}
            </Link>
          </h2>
          <p className="mcard-url truncate faint">{hostOf(m.url)}</p>
        </div>
        <StatusBadge status={m.status} />
      </div>

      <div className="mcard-spark">
        {series.isPending ? <Skeleton h={38} r={8} /> : <Sparkline values={values} status={m.status} label={`${m.name} response time, last 24 hours`} />}
      </div>

      {m.status === 'down' && m.lastError && (
        <p className="mcard-error" role="status">
          {m.lastError}
        </p>
      )}

      <dl className="mcard-stats">
        <div>
          <dt>Uptime 24h</dt>
          <dd className="num">{formatPercent(m.uptime24h)}</dd>
        </div>
        <div>
          <dt>Response</dt>
          <dd className="num">{m.status === 'paused' ? '—' : formatMs(m.lastResponseMs)}</dd>
        </div>
        <div>
          <dt>Checked</dt>
          <dd className="num" title={m.lastCheckedAt ?? undefined}>
            {m.status === 'pending' ? 'soon' : timeAgo(m.lastCheckedAt, now)}
          </dd>
        </div>
      </dl>

      <div className="mcard-foot">
        <span className="faint small">Every {formatInterval(m.intervalSeconds)}</span>
        <IconButton icon={m.paused ? 'play' : 'pause'} label={m.paused ? `Resume ${m.name}` : `Pause ${m.name}`} onClick={toggle} disabled={update.isPending} className="mcard-action" />
      </div>
    </article>
  );
}

export function MonitorCardSkeleton() {
  return (
    <div className="mcard" aria-hidden="true">
      <div className="mcard-top">
        <Skeleton w={12} h={12} r={12} />
        <div className="mcard-title">
          <Skeleton w="60%" h={16} />
          <Skeleton w="40%" h={12} className="mt-sm" />
        </div>
        <Skeleton w={54} h={22} r={999} />
      </div>
      <Skeleton h={38} r={8} className="mt" />
      <div className="mcard-stats">
        <Skeleton h={30} />
        <Skeleton h={30} />
        <Skeleton h={30} />
      </div>
    </div>
  );
}
