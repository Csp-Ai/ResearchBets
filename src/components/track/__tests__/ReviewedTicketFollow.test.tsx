// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { TicketPulsePage } from '@/src/components/track/TicketPulsePage';
import { OpenTicketsPanel } from '@/src/components/track/OpenTicketsPanel';
import { listTrackedTickets, saveTrackedTicket } from '@/src/core/track/store';

let ticketQuery = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useSearchParams: () => ticketQuery,
}));
afterEach(() => {
  ticketQuery = new URLSearchParams();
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


it('opens an exact older reviewed ticket first and can reveal the full saved list', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  for (let index = 1; index <= 8; index++) {
    saveTrackedTicket({
      ticketId: 'ticket_fixture-' + index, slip_id: 'fixture-' + index,
      createdAt: '2026-12-06T00:00:0' + index + '.000Z',
      sourceHint: 'screenshot', rawSlipText: '', mode: 'live',
      provenance: { source_type: 'parser_derived', mode: 'live', review_state: 'reviewed' },
      legs: [{ legId: 'fixture-leg-' + index, player: 'Example ' + index, league: 'NFL',
        marketType: 'receiving_yards', direction: 'over', threshold: 49.5,
        source: 'screenshot_reviewed', parseConfidence: 'high' }],
    });
  }
  ticketQuery = new URLSearchParams('ticketId=ticket_fixture-1');
  const pulse = render(<TicketPulsePage />);
  await screen.findByRole('heading', { name: 'Selected reviewed ticket' });
  const list = within(screen.getByRole('region', { name: 'Reviewed ticket tracking' }));
  expect(list.getAllByRole('article')).toHaveLength(5);
  expect(within(list.getAllByRole('article')[0]!).getByText(/Example 1 ·/)).toBeTruthy();
  expect(list.queryByText(/Example 2 ·/)).toBeNull();
  fireEvent.click(list.getByRole('button', { name: 'Show more saved tickets' }));
  expect(list.getAllByRole('article')).toHaveLength(8);
  expect(list.getByText(/Example 2 ·/)).toBeTruthy();
  expect(list.queryByRole('button', { name: 'Show more saved tickets' })).toBeNull();
  ticketQuery = new URLSearchParams('ticketId=ticket_fixture-2');
  pulse.rerender(<TicketPulsePage />);
  expect(within(list.getAllByRole('article')[0]!).getByText(/Example 2 ·/)).toBeTruthy();
  expect(fetchMock).not.toHaveBeenCalled();
});

it('keeps different reviewed tickets with identical terms and save times', () => {
  const fixture = {
    ticketId: 'ticket_fixture-A', slip_id: 'fixture-A', createdAt: '2026-12-06T00:00:00.000Z',
    sourceHint: 'screenshot', rawSlipText: '', mode: 'live',
    provenance: { source_type: 'parser_derived', mode: 'live', review_state: 'reviewed' },
    legs: [{ legId: 'leg', player: 'Example', league: 'NFL', marketType: 'receiving_yards',
      direction: 'over', threshold: 49.5, source: 'screenshot_reviewed', parseConfidence: 'high' }],
  } satisfies Parameters<typeof saveTrackedTicket>[0];
  saveTrackedTicket(fixture);
  saveTrackedTicket({ ...fixture, ticketId: 'ticket_fixture-B', slip_id: 'fixture-B' });
  expect(listTrackedTickets()).toHaveLength(2);
});
