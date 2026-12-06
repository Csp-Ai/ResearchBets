import React from 'react';

const WORKSPACES = [
  { label: 'Home', href: '/' },
  { label: 'BTC', href: '/markets.html?market=BTC' },
  { label: 'SPY', href: '/markets.html?market=SPY' },
  { label: 'Sports', href: '/research-bets' }
] as const;

// Parent routes stay browser links: Next's sports basePath must not prefix them.
export function BenderParentNav() {
  if (process.env.NEXT_PUBLIC_RESEARCHBETS_BASE_PATH !== '/research-bets') return null;
  return (
    <header className="bender-shell">
      <div className="bender-shell__inner">
        <div className="bender-shell__brand-row">
          <a className="bender-shell__brand" href="/" aria-label="Bender home">
            <span className="bender-shell__wordmark">BENDER<span>.</span></span>
            <span className="bender-shell__crew">CHRIS × OMAR</span>
          </a>
          <span className="bender-shell__tag">BETA</span>
        </div>
        <nav className="bender-shell__nav" aria-label="Bender workspaces">
          {WORKSPACES.map(({ label, href }) => (
            <a key={href} href={href} aria-current={label === 'Sports' ? 'page' : undefined}>{label}</a>
          ))}
        </nav>
      </div>
    </header>
  );
}
