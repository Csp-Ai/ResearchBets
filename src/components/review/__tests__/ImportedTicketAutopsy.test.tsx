// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ImportedTicketAutopsy } from '../ImportedTicketAutopsy';
import { summarizeImportedAutopsy } from '@/src/core/review/importedAutopsy';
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
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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
