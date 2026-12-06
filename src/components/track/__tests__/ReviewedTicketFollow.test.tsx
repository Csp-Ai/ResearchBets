// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OpenTicketsPanel } from '@/src/components/track/OpenTicketsPanel';
import { saveTrackedTicket } from '@/src/core/track/store';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

it('keeps an unsupported reviewed ticket visible and never auto-polls it for guessed progress', async () => {
  saveTrackedTicket({
    ticketId: 'reviewed:example', createdAt: '2026-12-06T00:00:00.000Z',
    sourceHint: 'screenshot', rawSlipText: '', mode: 'live',
    provenance: { source_type: 'parser_derived', mode: 'live', review_state: 'reviewed' },
    legs: [
      { legId: 'example:1', league: 'NCAAF', player: 'Example State', threshold: 0, marketType: 'moneyline', direction: 'over', source: 'screenshot_reviewed', parseConfidence: 'high' },
      { legId: 'example:2', league: 'NFL', player: 'Example Player', threshold: 1, marketType: 'anytime_td', direction: 'over', ladder: true, source: 'screenshot_reviewed', parseConfidence: 'high' },
    ],
  });
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  render(<OpenTicketsPanel mode="live" />);
  expect(await screen.findByText('Ticket settlement unknown')).toBeTruthy();
  expect(screen.getAllByText('Unknown', { exact: true })).toHaveLength(2);
  expect(screen.getByText('Example State · moneyline')).toBeTruthy();
  expect(screen.queryByText('No open tickets')).toBeNull();
  expect(screen.queryByText(/cooked|cashout available/i)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});
