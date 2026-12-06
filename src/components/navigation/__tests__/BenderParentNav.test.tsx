// @vitest-environment jsdom
import React from 'react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { BenderParentNav } from '../BenderParentNav';

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('Bender parent workspace navigation', () => {
  it('pins the vendored stylesheet to the shared Bender shell', () => {
    const stylesheet = readFileSync('app/bender-shell.css');
    expect(createHash('sha256').update(stylesheet).digest('hex'))
      .toBe('07450596230282a827b39594bb8d45cf5233d292e18ef698ce446c4b2dcd1277');
  });
  it('renders no Bender navigation on standalone ResearchBets', () => {
    vi.stubEnv('NEXT_PUBLIC_RESEARCHBETS_BASE_PATH', '');
    render(<BenderParentNav />);
    expect(screen.queryByRole('navigation', { name: 'Bender workspaces' })).toBeNull();
  });
  it('preserves exact parent destinations without sports basePath prefixes', () => {
    vi.stubEnv('NEXT_PUBLIC_RESEARCHBETS_BASE_PATH', '/research-bets');
    render(<BenderParentNav />);
    expect(screen.getByRole('link', { name: 'Bender home' }).getAttribute('href')).toBe('/');
    const nav = within(screen.getByRole('navigation', { name: 'Bender workspaces' }));
    for (const [name, href] of [['Home','/'],['BTC','/markets.html?market=BTC'],['SPY','/markets.html?market=SPY'],['Sports','/research-bets']]) {
      expect(nav.getByRole('link', { name }).getAttribute('href')).toBe(href);
    }
    expect(nav.getByRole('link', { name: 'Sports' }).getAttribute('aria-current')).toBe('page');
  });
});
