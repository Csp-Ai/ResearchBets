// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { BenderParentNav } from '../BenderParentNav';

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('Bender parent workspace navigation', () => {
  it('renders no Bender navigation on standalone ResearchBets', () => {
    vi.stubEnv('NEXT_PUBLIC_RESEARCHBETS_BASE_PATH', '');
    render(<BenderParentNav />);
    expect(screen.queryByRole('navigation', { name: 'Bender workspaces' })).toBeNull();
  });
  it('preserves exact parent destinations without sports basePath prefixes', () => {
    vi.stubEnv('NEXT_PUBLIC_RESEARCHBETS_BASE_PATH', '/research-bets');
    render(<BenderParentNav />);
    const nav = within(screen.getByRole('navigation', { name: 'Bender workspaces' }));
    for (const [name, href] of [['Home','/'],['BTC','/markets.html?market=BTC'],['SPY','/markets.html?market=SPY'],['ResearchBets','/research-bets']]) {
      expect(nav.getByRole('link', { name }).getAttribute('href')).toBe(href);
    }
    expect(nav.getByRole('link', { name: 'ResearchBets' }).getAttribute('aria-current')).toBe('true');
  });
});
