import { useId, useState } from 'react';
import { useNow } from '../hooks/useNow';
import { Icon } from './Icon';

/** Concentric rings radiating from a point: the "pulse" motif. Pure CSS animation. */
export function PulseRings() {
  return (
    <div className="rings" aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
    </div>
  );
}

/** An ECG-style heartbeat line that scrolls forever. Pure SVG + CSS. */
export function Heartbeat({ tone = 'up' }: { tone?: 'up' | 'down' }) {
  const gid = `hb${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const beat = 'M0 30 H40 L48 30 L56 8 L66 52 L74 30 H120 L128 30 L134 20 L140 30 H200';
  return (
    <div className={`heartbeat heartbeat-${tone}`} aria-hidden="true">
      <svg viewBox="0 0 400 60" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={gid} x1="0" x2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity="0" />
            <stop offset="0.25" stopColor="currentColor" stopOpacity="1" />
            <stop offset="0.85" stopColor="currentColor" stopOpacity="1" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g className="heartbeat-track">
          <path d={beat} />
          <path d={beat} transform="translate(200 0)" />
        </g>
      </svg>
    </div>
  );
}

const SERVICES = [
  { name: 'Web app', base: 212 },
  { name: 'REST API', base: 96 },
  { name: 'Checkout', base: 341 },
  { name: 'Auth service', base: 143 },
];

/** A fake "live" status card for the landing hero. No network: values wobble from a local tick. */
export function LiveCard() {
  const now = useNow();
  const tick = Math.floor(now / 2200);
  const [bars] = useState(() => Array.from({ length: 48 }, (_, i) => (i === 17 || i === 18 ? 'degraded' : 'operational')));
  const ago = (Math.floor(now / 1000) % 30) + 1;

  return (
    <div className="livecard" role="img" aria-label="Illustration of a PulseWatch status card showing four services operational with response times">
      <div className="livecard-head">
        <span className="livecard-live">
          <i /> Live
        </span>
        <span className="livecard-title">Acme Cloud</span>
        <span className="pill pill-up">All systems operational</span>
      </div>
      <Heartbeat />
      <ul className="livecard-list">
        {SERVICES.map((s, i) => {
          const wobble = Math.round(Math.sin((tick + i * 3) * 1.7) * s.base * 0.09 + Math.cos(tick * 0.9 + i) * 4);
          return (
            <li key={s.name}>
              <span className="dot dot-up" style={{ width: 9, height: 9 }}>
                <span className="dot-ring" />
              </span>
              <span className="livecard-name">{s.name}</span>
              <span className="livecard-ms num">{s.base + wobble} ms</span>
              <span className="livecard-up num">{(99.9 + ((i * 3) % 10) / 100).toFixed(2)}%</span>
            </li>
          );
        })}
      </ul>
      <div className="livecard-strip">
        {bars.map((b, i) => (
          <span key={i} className={`strip-bar sev-${b}`} style={{ animationDelay: `${i * 18}ms` }} />
        ))}
      </div>
      <div className="livecard-foot faint small">
        <span>
          <Icon name="clock" size={13} /> checked {ago}s ago
        </span>
        <span>90 days</span>
      </div>
    </div>
  );
}
