// @vitest-environment jsdom

import React from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ReviewedTicketXRay } from '@/src/components/xray/ReviewedTicketXRay';
import { DRAFT_SLIP_STORAGE_KEY, DraftSlipStore, type DraftSlipIngestion } from '@/src/core/slips/draftSlipStore';
import { listTrackedTickets } from '@/src/core/track/store';
import { renderWithProviders } from '@/src/test-utils/renderWithProviders';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({push}) }));

const first: DraftSlipIngestion = {
  origin: 'screenshot', userTicketStatus: 'proposed', rawExtractedText: 'TEST private OCR text',
  parsedCandidate: [], confirmedAt: '2026-12-06T00:00:00.000Z', analysisMode: 'research_only',
  confirmedLegs: [
    { legId: 'a', sourceScreenshotIndex: 1, league: 'NBA', player: 'Test Player', marketType: 'points', threshold: 10, direction: 'over', ladder: true },
    { legId: 'b', league: 'Unknown', player: 'Unknown Player', marketType: 'custom', threshold: 2, direction: 'under', unsupportedMarket: true },
  ],
};
const terms = { code: 'TERMS', text: 'Context does not verify ticket terms, confirmation, outcomes or probabilities.' };
const payload = {
  byLegId: {}, sourceBrief: { method: 'deterministic-v1', status: 'observed', checkedSelections: 1,
    facts: [{ text: '1 of 1 selections have a candidate event match.', source: 'The Odds API', retrievedAt: null }],
    gaps: [terms],
  },
};
const stub = (data: unknown) => vi.fn(async () => Response.json(data));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); push.mockReset(); });

it('renders checked coverage separately from ticket confirmation without a second context request', async () => {
  const f = stub(payload);
  vi.stubGlobal('fetch', f);
  renderWithProviders(<ReviewedTicketXRay ingestion={first} />);
  const coverage = await screen.findByText('Source coverage · 1 of 2 confirmed selections checked');
  fireEvent.click(coverage);
  expect(screen.getByText('Source: The Odds API.')).toBeTruthy();
  expect(screen.getByText(terms.text)).toBeTruthy();
  expect(screen.getByText(/Test Player · points · 10\+/)).toBeTruthy();
  const relevant = f.mock.calls as unknown as Array<[string, RequestInit]>;
  const matching = relevant.filter(([url]) => url === '/api/run/ticket-evidence');
  expect(matching).toHaveLength(1);
  expect(JSON.parse(String(matching[0]?.[1].body)).legs).toEqual([
    { id: 'a', league: 'NBA', market: 'points', player: 'Test Player' },
  ]);
  expect(matching[0]?.[1].body).not.toContain('private OCR text');
});

it('omits malformed/mismatched briefs and keeps the original X-Ray usable', async () => {
  vi.stubGlobal('fetch', stub({ ...payload, sourceBrief: { ...payload.sourceBrief, checkedSelections: 2 } }));
  renderWithProviders(<ReviewedTicketXRay ingestion={first} />);
  await screen.findByText(/Data unavailable from independent sources/);
  expect(screen.queryByText(/Source coverage/)).toBeNull();
  expect(screen.getByText('Inspect Each Leg')).toBeTruthy();
});

it('does not carry coverage from the previous ticket or fetch when the new one is unsupported', async () => {
  const f = stub(payload);
  vi.stubGlobal('fetch', f);
  const { rerender } = renderWithProviders(<ReviewedTicketXRay ingestion={first} />);
  await screen.findByText(/Source coverage/);
  const next: DraftSlipIngestion = { ...first, confirmedLegs: [first.confirmedLegs[1]!] };
  rerender(<ReviewedTicketXRay ingestion={next} />);
  await waitFor(() => expect(screen.getByText(/None of the confirmed selections are covered/)).toBeTruthy());
  expect(screen.queryByText(/Source coverage/)).toBeNull();
  expect((f.mock.calls as unknown as Array<[string]>).filter(([url]) => url === '/api/run/ticket-evidence')).toHaveLength(1);
});

it('shows a sample count and date range without a hit-rate claim', async () => {
  vi.stubGlobal('fetch', stub({ byLegId: { a: { history: {
    source: 'SportsDataIO', freshness: 'historical', retrievedAt: '2026-12-06T00:00:00.000Z',
    games: [{ date: '2026-12-04', value: 17 }, { date: '2026-12-01', value: 10 }],
  } } } }));
  renderWithProviders(<ReviewedTicketXRay ingestion={first} />);
  await screen.findByText(/Available source evidence is listed by selection/);
  fireEvent.click(screen.getByText(/Test Player · points · 10\+/));
  expect(screen.getByText('Sample: 2 game logs, 2026-12-01 to 2026-12-04. Not complete coverage.')).toBeTruthy();
  expect(screen.queryByText(/hit rate/i)).toBeNull();
});


it('tracks only on explicit click, saves exact confirmed selections locally, and navigates to Pulse', async () => {
  vi.stubGlobal('fetch', stub({byLegId: {}}));
  const ingestion = {...first, confirmedLegs: [first.confirmedLegs[0]!]};
  DraftSlipStore.replaceState({
    slip_id: 'reviewed-slip', trace_id: 'reviewed-trace', ingestion,
    legs: [{id:'a', marketType:'points', player:'Test Player', line:'10+'}],
  });
  renderWithProviders(<ReviewedTicketXRay ingestion={ingestion} />);
  const button = await screen.findByRole('button', {name: 'Save to Pulse'});
  expect(listTrackedTickets()).toEqual([]);
  expect(push).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(listTrackedTickets()[0]?.legs).toMatchObject([
    {legId:'ticket_reviewed-slip:a', player:'Test Player', threshold:10, ladder:true},
  ]);
  expect(listTrackedTickets()[0]?.rawSlipText).toBe('');
  const route = new URL(String(push.mock.calls[0]?.[0]), 'https://fixture.test');
  expect(route.pathname).toBe('/pulse');
  expect(route.searchParams.get('ticketId')).toBe('ticket_reviewed-slip');
  expect(route.searchParams.get('trace_id')).toBe('reviewed-trace');
});

it('refuses to track an incomplete reviewed ticket', async () => {
  vi.stubGlobal('fetch', stub({byLegId: {}}));
  const ingestion = {...first, recognizedLegCount: 2, confirmedLegs: [first.confirmedLegs[0]!]};
  DraftSlipStore.replaceState({
    slip_id:'reviewed-slip', trace_id:'reviewed-trace', ingestion,
    legs:[{id:'a', marketType:'points', player:'Test Player', line:'10+'}],
  });
  renderWithProviders(<ReviewedTicketXRay ingestion={ingestion} />);
  await screen.findByText('Confirm every selection on the complete ticket before tracking it in Pulse.');
  expect((screen.getByRole('button', {name:'Save to Pulse'}) as HTMLButtonElement).disabled).toBe(true);
  expect(listTrackedTickets()).toEqual([]);
});


it('rechecks the tab and reviewed identity at click time', async () => {
  vi.stubGlobal('fetch', stub({byLegId: {}}));
  const ingestion = {...first, confirmedLegs: [first.confirmedLegs[0]!]};
  const draft = {
    slip_id:'reviewed-slip', trace_id:'reviewed-trace', ingestion,
    legs:[{id:'a', marketType:'points' as const, player:'Test Player', line:'10+'}],
  };
  DraftSlipStore.replaceState(draft);
  renderWithProviders(<ReviewedTicketXRay ingestion={ingestion} />);
  const button = await screen.findByRole('button', {name:'Save to Pulse'});
  // Simulate a newer record reaching storage before the reactive state updates.
  sessionStorage.setItem(DRAFT_SLIP_STORAGE_KEY, JSON.stringify({
    ...draft, version:2, trace_id:'changed-trace',
  }));
  window.history.replaceState({}, '', '/stress-test?slip_id=reviewed-slip&trace_id=reviewed-trace');
  fireEvent.click(button);
  expect(await screen.findByText(/Ticket not saved/)).toBeTruthy();
  expect(listTrackedTickets()).toEqual([]);
  expect(push).not.toHaveBeenCalled();
});
