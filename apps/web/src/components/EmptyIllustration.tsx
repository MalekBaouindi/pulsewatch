/** Hand-drawn SVG: a radar sweeping over a browser window with a flatline turning into a heartbeat. */
export function EmptyIllustration() {
  return (
    <svg className="illu" viewBox="0 0 320 220" role="img" aria-label="Illustration of a radar and a browser window waiting for its first monitor">
      <defs>
        <linearGradient id="il-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7c5cff" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
        <radialGradient id="il-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="#7c5cff" stopOpacity="0.28" />
          <stop offset="1" stopColor="#7c5cff" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="il-sweep" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#22d3ee" stopOpacity="0" />
          <stop offset="1" stopColor="#22d3ee" stopOpacity="0.55" />
        </linearGradient>
      </defs>
      <circle cx="160" cy="110" r="104" fill="url(#il-glow)" />
      <g className="illu-ring" fill="none" stroke="currentColor" strokeWidth="1">
        <circle cx="160" cy="110" r="96" opacity="0.18" />
        <circle cx="160" cy="110" r="68" opacity="0.22" />
        <circle cx="160" cy="110" r="40" opacity="0.28" />
      </g>
      <g className="illu-sweep" style={{ transformOrigin: '160px 110px' }}>
        <path d="M160 110 L256 110 A96 96 0 0 0 233 48 Z" fill="url(#il-sweep)" />
        <line x1="160" y1="110" x2="256" y2="110" stroke="#22d3ee" strokeWidth="1.5" />
      </g>
      <g>
        <rect x="88" y="62" width="144" height="96" rx="12" className="illu-win" />
        <path d="M88 82h144" className="illu-line" />
        <circle cx="101" cy="72" r="3" fill="#f87171" />
        <circle cx="112" cy="72" r="3" fill="#fbbf24" />
        <circle cx="123" cy="72" r="3" fill="#34d399" />
        <rect x="100" y="94" width="58" height="6" rx="3" className="illu-bar" />
        <rect x="100" y="106" width="36" height="6" rx="3" className="illu-bar" />
        <path d="M100 138h28l8-18 12 34 9-20h22" fill="none" stroke="url(#il-g)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="illu-beat" />
      </g>
      <circle cx="244" cy="58" r="5" fill="#34d399" />
      <circle cx="244" cy="58" r="5" fill="none" stroke="#34d399" className="illu-ping" />
      <circle cx="78" cy="148" r="3.500" fill="#fbbf24" opacity="0.9" />
      <circle cx="262" cy="150" r="3" fill="#7c5cff" />
    </svg>
  );
}
