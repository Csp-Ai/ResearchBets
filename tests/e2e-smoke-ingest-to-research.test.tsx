// @vitest-environment jsdom

import React from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import IngestionPage from '@/app/(product)/ingest/page';
import { renderWithProviders } from '@/src/test-utils/renderWithProviders';
import { DraftSlipStore } from '@/src/core/slips/draftSlipStore';
import { listTrackedTickets } from '@/src/core/track/store';
import { draftSlipToTrackedTicket } from '@/src/core/track/fromDraftSlip';

const push = vi.fn();
let query = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: push }),
  useSearchParams: () => query
}));
vi.mock('@/src/core/pipeline/runSlip', () => ({
  computeLegRisk: vi.fn(() => ({ riskScore: 12, riskBand: 'moderate', factors: ['Line moved 1.0'] })),
  runSlip: vi.fn(async () => 'trace-smoke-ivan')
}));

const validLeg = {
  legId: 'leg-1', league: 'NBA', player: 'Jayson Tatum', marketType: 'points',
  marketLabel: 'Points', threshold: 29.5, direction: 'over', odds: '-110',
  source: 'paste', parseConfidence: 'high', rawText: 'Jayson Tatum over 29.5 points (-110)'
};

describe('smoke: screenshot/paste review to X-Ray', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  beforeEach(() => {
    push.mockReset();
    query = new URLSearchParams();
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unexpected request during local import'); }));
  });

  it('keeps unknown or unreadable text out of X-Ray', async () => {
    renderWithProviders(<IngestionPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste ticket' }));
    fireEvent.change(screen.getByPlaceholderText(/paste each leg on a new line/i), {
      target: { value: 'Unreadable screenshot text' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review extracted ticket' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Analyze My Ticket' })).toBeTruthy());
    expect(screen.getByRole('checkbox', { name: /Confirm leg 1/ })).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'Analyze My Ticket' }));
    expect(await screen.findByText(/Review every leg before analysis/)).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
    expect(DraftSlipStore.getState().legs).toEqual([]);
  });

  it('requires explicit leg confirmation and preserves ticket identity', async () => {
    renderWithProviders(<IngestionPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste ticket' }));
    fireEvent.change(screen.getByPlaceholderText(/paste each leg on a new line/i), {
      target: { value: 'FanDuel Sportsbook\n' + validLeg.rawText + '\nAccount ID: PRIVATE-SMOKE-CANARY' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review extracted ticket' }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Confirm leg 1/ })).toBeTruthy());
    expect(push).not.toHaveBeenCalled();
    expect((screen.getByLabelText(/Sportsbook \(OCR suggestion: FanDuel/) as HTMLSelectElement).value).toBe('FanDuel');
    fireEvent.change(screen.getByLabelText(/Sportsbook \(OCR suggestion: FanDuel/), {target: {value:'DraftKings'}});
    fireEvent.change(screen.getByRole('region', { name: 'Leg 1' }).querySelector('select')!, { target: { value: 'NBA' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Confirm leg 1/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Analyze My Ticket' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringContaining('/stress-test')));
    const draft = DraftSlipStore.getState();
    expect(draft.slip_id).toBeTruthy();
    expect(draft.trace_id).toBeTruthy();
    expect(draft.ingestion?.userTicketStatus).toBe('proposed');
    expect(draft.ingestion?.observedSportsbook).toBe('FanDuel');
    expect(draft.ingestion?.userSelectedSportsbook).toBe('DraftKings');
    expect(draft.ingestion?.origin).toBe('paste');
    expect(JSON.stringify(draft)).not.toContain('PRIVATE-SMOKE-CANARY');
    expect(draft.ingestion?.parsedCandidate).toHaveLength(1);
    expect(draft.legs[0]?.player).toBe('Jayson Tatum');
    const tracked = draftSlipToTrackedTicket({
      draft, spine: { sport: 'NBA', date: '2026-11-21', tz: 'UTC', mode: 'live' }
    });
    expect(tracked.slip_id).toBe(draft.slip_id);
    expect(tracked.trace_id).toBe(draft.trace_id);
    expect(tracked.sourceHint).toBe('paste');
    expect(tracked.provenance?.source_type).toBe('parser_derived');
    expect(tracked.provenance?.review_state).toBe('reviewed');
    expect(tracked.legs[0]?.source).toBe('paste_reviewed');
    expect(tracked.legs[0]?.league).toBe('NBA');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('saves a complete reviewed ticket directly to Pulse with no X-Ray detour or upload', async () => {
    renderWithProviders(<IngestionPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste ticket' }));
    fireEvent.change(screen.getByPlaceholderText(/paste each leg on a new line/i), {
      target: { value: 'NFL John Example over 49.5 receiving yards -110\nAccount ID: DO-NOT-SAVE' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review extracted ticket' }));
    const openPulse = await screen.findByRole('button', { name: 'Open Pulse' });
    expect(openPulse).toHaveProperty('disabled', true);
    const league = screen.getByRole('region', { name: 'Leg 1' }).querySelector('select')!;
    fireEvent.change(league, { target: { value: 'NFL' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /I checked all 1 selections/ }));
    fireEvent.click(openPulse);
    expect(push).toHaveBeenCalledWith(expect.stringContaining('/pulse'));
    expect(push).not.toHaveBeenCalledWith(expect.stringContaining('/stress-test'));
    const payload = localStorage.getItem('rb:tracked-tickets:v1')!;
    expect(payload).not.toContain('DO-NOT-SAVE');
    expect(JSON.parse(payload).tickets[0].legs[0]).toMatchObject({
      league: 'NFL', marketType: 'receiving_yards', threshold: 49.5, direction: 'over',
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('assigns a new ticket when pasted source text is replaced after a Pulse save', async () => {
    renderWithProviders(<IngestionPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste ticket' }));
    for (const line of [49.5, 59.5]) {
      fireEvent.change(screen.getByPlaceholderText(/paste each leg on a new line/i), {
        target: { value: 'NFL John Example over ' + line + ' receiving yards -110' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Review extracted ticket' }));
      const open = await screen.findByRole('button', { name: 'Open Pulse' });
      fireEvent.change(screen.getByRole('region', { name: 'Leg 1' }).querySelector('select')!, { target: { value: 'NFL' } });
      fireEvent.click(screen.getByRole('checkbox', { name: /I checked all 1 selections/ }));
      fireEvent.click(open);
    }
    const tickets = listTrackedTickets();
    expect(tickets).toHaveLength(2);
    expect(tickets.map(ticket => ticket.legs[0]?.threshold).sort()).toEqual([49.5, 59.5]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('resumes and amends the saved ticket instead of creating a new one', async () => {
    const initial = renderWithProviders(<IngestionPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste ticket' }));
    fireEvent.change(screen.getByPlaceholderText(/paste each leg on a new line/i), {
      target: { value: 'NFL John Example over 49.5 receiving yards -110' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review extracted ticket' }));
    const open = await screen.findByRole('button', { name: 'Open Pulse' });
    fireEvent.change(screen.getByRole('region', { name: 'Leg 1' }).querySelector('select')!, { target: { value: 'NFL' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /I checked all 1 selections/ }));
    fireEvent.click(open);
    const saved = listTrackedTickets()[0]!;
    initial.unmount();

    query = new URLSearchParams({ resume: '1', slip_id: saved.slip_id!, trace_id: saved.trace_id! });
    renderWithProviders(<IngestionPage />);
    fireEvent.change(await screen.findByRole('spinbutton'), { target: { value: '51.5' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /I checked all 1 selections/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Pulse' }));
    const amended = listTrackedTickets();
    expect(amended).toHaveLength(1);
    expect(amended[0]).toMatchObject({ ticketId: saved.ticketId, slip_id: saved.slip_id, trace_id: saved.trace_id, legs: [{ threshold: 51.5 }] });

    cleanup();
    query = new URLSearchParams({ resume: '1', slip_id: 'different-slip' });
    renderWithProviders(<IngestionPage />);
    expect((await screen.findByRole('alert')).textContent).toContain('This draft is no longer available');
    expect(screen.queryByRole('button', { name: 'Open Pulse' })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('opens an old slip in Autopsy without opening Pulse or calling a provider', async () => {
    renderWithProviders(<IngestionPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste ticket' }));
    fireEvent.change(screen.getByPlaceholderText(/paste each leg on a new line/i), {
      target: { value: 'NFL John Example over 49.5 receiving yards -110\nAccount ID: PRIVATE-AUTOPSY-CANARY' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review extracted ticket' }));
    const open = await screen.findByRole('button', { name: 'Open Ticket Autopsy' });
    expect(open).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByRole('region', { name: 'Leg 1' }).querySelector('select')!, { target: { value: 'NFL' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /I checked all 1 selections/ }));
    fireEvent.click(open);
    expect(push).toHaveBeenCalledWith(expect.stringMatching(/\/review.*autopsy=1/));
    expect(localStorage.getItem('rb:tracked-tickets:v1')).toBeNull();
    expect(JSON.stringify(DraftSlipStore.getState())).not.toContain('PRIVATE-AUTOPSY-CANARY');
    expect(fetch).not.toHaveBeenCalled();
  });
});
