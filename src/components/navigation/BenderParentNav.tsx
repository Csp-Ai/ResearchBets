import React from 'react';

const WORKSPACES = [
  { label: 'Home', href: '/' },
  { label: 'BTC', href: '/markets.html?market=BTC' },
  { label: 'SPY', href: '/markets.html?market=SPY' },
  { label: 'ResearchBets', href: '/research-bets' }
] as const;

// Deliberately use browser navigation: Home/BTC/SPY are parent-zone routes,
// not Next.js routes. Never let the sports basePath prefix them.
export function BenderParentNav() {
  if (process.env.NEXT_PUBLIC_RESEARCHBETS_BASE_PATH !== '/research-bets') return null;
  return (
    <nav aria-label="Bender workspaces" className="relative z-50 mx-auto w-full max-w-[1400px] px-3 pt-3 sm:px-6">
      <div className="grid grid-cols-4 gap-1 rounded-xl border border-[#263b56] bg-[#0e1726] p-1 font-sans">
        {WORKSPACES.map(({ label, href }) => (
          <a key={href} href={href} aria-current={label === 'ResearchBets' ? 'true' : undefined}
            className={'flex min-h-11 min-w-0 items-center justify-center break-words rounded-lg px-1 text-center text-[11px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#80beff] sm:text-sm ' +
              (label === 'ResearchBets' ? 'bg-[#173c67] text-[#e1f0ff]' : 'text-[#9db1cc] hover:bg-[#1c3552] hover:text-white')}>
            {label}
          </a>
        ))}
      </div>
    </nav>
  );
}
