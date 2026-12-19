import { useId } from 'react';
import { Link } from 'react-router-dom';

export function LogoMark({ size = 28 }: { size?: number }) {
  const gid = `lg${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7c5cff" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="#0b1020" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" fill="none" stroke="rgba(255,255,255,.14)" />
      <path d="M4 17h6l3-8 5 15 3-7h7" fill="none" stroke={`url(#${gid})`} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ to = '/', label = true }: { to?: string; label?: boolean }) {
  return (
    <Link to={to} className="logo" aria-label="PulseWatch home">
      <LogoMark />
      {label && <span className="logo-word">PulseWatch</span>}
    </Link>
  );
}
