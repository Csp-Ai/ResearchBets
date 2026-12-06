import React from 'react';

import { WALKTHROUGH_HOME } from '@/src/preview/walkthrough-gate';

const WORKSPACES = [
  { label: 'Home', href: '/' },
  { label: 'BTC', href: '/markets.html?market=BTC' },
  { label: 'SPY', href: '/markets.html?market=SPY' },
  { label: 'Sports', href: '/research-bets' }
] as const;

// Parent routes stay browser links: Next's sports basePath must not prefix them.
export function BenderParentNav() {
  if (process.env.NEXT_PUBLIC_RESEARCHBETS_BASE_PATH !== '/research-bets') return null;
  const walkthrough = process.env.NEXT_PUBLIC_BENDER_WALKTHROUGH === '1';
  const parentHref = (href: string) => walkthrough && href !== '/research-bets'
    ? WALKTHROUGH_HOME + (href === '/' ? '' : href)
    : href;
  return (
    <header className="bender-shell">
      <div className="bender-shell__inner">
        <div className="bender-shell__brand-row">
          <a className="bender-shell__brand" href={parentHref('/')} aria-label="Bender home">
            <span className="bender-shell__wordmark">BENDER<span>.</span></span>
            <span className="bender-shell__crew">CHRIS × OMAR</span>
          </a>
          <span className="bender-shell__tag">{walkthrough ? 'WALKTHROUGH' : 'BETA'}</span>
        </div>
        <nav className="bender-shell__nav" aria-label="Bender workspaces">
          {WORKSPACES.map(({ label, href }) => (
            <a key={href} href={parentHref(href)} aria-current={label === 'Sports' ? 'page' : undefined}>{label}</a>
          ))}
        </nav>
      </div>
      {walkthrough ? <p className="mx-auto max-w-[1040px] bg-[#17314e] px-4 py-2 text-sm text-[#d9e6f8]">Private walkthrough. Use sample slips only. Live feeds and server saving are off.</p> : null}
    </header>
  );
}
