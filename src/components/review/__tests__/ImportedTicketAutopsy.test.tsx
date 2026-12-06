// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ImportedTicketAutopsy } from '../ImportedTicketAutopsy';
import { summarizeImportedAutopsy } from '@/src/core/review/importedAutopsy';
import { findLocalAutopsy, LOCAL_AUTOPSY_KEY, reopenLocalAutopsy } from '@/src/core/review/localAutopsyStore';
import type { ConfirmedIngestionLeg, DraftSlipIngestion } from '@/src/core/slips/draftSlipStore';

const leg = (id: string, player: string, marketType: string, threshold: number, options: Partial<ConfirmedIngestionLeg> = {}): ConfirmedIngestionLeg => ({
  legId: id, player, marketType, threshold, league: 'NFL', direction: 'over', ladder: true, ...options,
});

const ingestion: DraftSlipIngestion = {
  origin: 'screenshot', userTicketStatus: 'settled', rawExtractedText: '',
  parsedCandidate: [], confirmedAt: '2026-12-06T04:50:00Z', analysisMode: 'full',
  confirmedLegs: [
    leg('1', 'Example Receiver', 'receiving_yards', 40),
    leg('2', 'Example Receiver', 'receptions', 3),
    leg('3', 'Example Tight End', 'receiving_yards', 25.5, { direction: 'under', ladder: false }),
  ],
};
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.localStorage.clear(); });

it('records misses and injury coverage separately without inferring a payout or writing history', () => {
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  render(<ImportedTicketAutopsy ingestion={ingestion} />);
  expect(screen.getByText(/0 marked hit.*3 unknown/)).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox', { name: /Example Receiver.*40\+/i }), { target: { value: 'hit' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Example Receiver.*3\+/i }), { target: { value: 'injury_covered' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Example Tight End.*Under 25.5/i }), { target: { value: 'miss' } });
  expect(screen.getByText(/1 marked hit.*1 marked miss.*1 injury covered/)).toBeTruthy();
  const takeaways = within(screen.getByRole('region', { name: 'Autopsy takeaways' }));
  expect(takeaways.getByText(/Example Tight End .* Under 25.5 was marked miss/)).toBeTruthy();
  expect(takeaways.getByText(/Multiple selections depend on Example Receiver \(2\)/)).toBeTruthy();
  expect(takeaways.getByText(/Injury-covered selections are separate from hits and voids/)).toBeTruthy();
  expect(network).not.toHaveBeenCalled();
});

it('keeps partial or duplicate approved legs out of automatic grade calculations', () => {
  const partial = { ...ingestion, recognizedLegCount: 10, confirmedLegs: [
    ingestion.confirmedLegs[0]!, ingestion.confirmedLegs[0]!, ingestion.confirmedLegs[2]!,
  ] };
  const report = summarizeImportedAutopsy(partial, new Map([['unmatched', 'hit'], ['1', 'push'], ['3', 'void']]));
  expect(report.incomplete).toBe(true);
  expect(report.rows).toHaveLength(2);
  expect(report.counts).toMatchObject({ hit: 0, miss: 0, push: 1, void: 1 });
  render(<ImportedTicketAutopsy ingestion={partial} />);
  expect(screen.getByText(/Partial ticket/)).toBeTruthy();
  expect(screen.getByText(/not proof the ticket won/)).toBeTruthy();
});


it('explicitly saves only local user marks and reopens them after the draft is gone', async () => {
  const identity = { slip_id: 'fixture-slip', trace_id: 'fixture-trace' };
  const candidate = { ...ingestion, rawExtractedText: 'RAW-ACCOUNT-CANARY', sourceArtifactId: 'ARTIFACT-CANARY' };
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  const first = render(<ImportedTicketAutopsy ingestion={candidate} identity={identity} />);
  fireEvent.change(screen.getByRole('combobox', { name: /Example Receiver.*3\+/i }), { target: { value: 'injury_covered' } });
  expect(localStorage.getItem(LOCAL_AUTOPSY_KEY)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save review on this device' }));
  expect(screen.getByRole('status').textContent).toContain('not verified grades');
  const raw = localStorage.getItem(LOCAL_AUTOPSY_KEY)!;
  expect(raw).not.toMatch(/CANARY|rawExtractedText|sourceArtifactId|payout/);
  expect(JSON.parse(raw)[0]?.authority).toBe('user_reported');
  expect(findLocalAutopsy({ ...identity, trace_id: 'wrong' })).toBeUndefined();
  first.unmount();

  const saved = findLocalAutopsy(identity)!;
  const reopened = reopenLocalAutopsy(saved);
  const second = render(<ImportedTicketAutopsy ingestion={reopened} identity={identity} />);
  expect(await screen.findByText(/0 marked hit.*1 injury covered.*2 unknown/)).toBeTruthy();
  second.unmount();

  const corrected = { ...candidate, confirmedLegs: candidate.confirmedLegs.map(leg =>
    leg.legId === '2' ? { ...leg, threshold: 4 } : leg) };
  render(<ImportedTicketAutopsy ingestion={corrected} identity={identity} />);
  expect(screen.getByText(/0 injury covered.*3 unknown/)).toBeTruthy();
  expect(network).not.toHaveBeenCalled();
});
