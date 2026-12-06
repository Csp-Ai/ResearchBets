// @vitest-environment jsdom

import React from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import IngestionPage from '@/app/(product)/ingest/page';
import { renderWithProviders } from '@/src/test-utils/renderWithProviders';
import { DraftSlipStore } from '@/src/core/slips/draftSlipStore';
import { draftSlipToTrackedTicket } from '@/src/core/track/fromDraftSlip';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: push }),
  useSearchParams: () => ({ get: () => null })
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
