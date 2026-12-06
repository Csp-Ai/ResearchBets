/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { NervousSystemProvider } from '@/src/components/nervous/NervousSystemContext';
import { OpenTicketsPanel } from '@/src/components/track/OpenTicketsPanel';
import { TrackSlipInput } from '@/src/components/track/TrackSlipInput';
import { listTrackedTickets } from '@/src/core/track/store';

vi.mock('@/src/features/ingest/ocr/ocrClient', () => ({ runOcr: vi.fn(async () => 'Jayson Tatum over 29.5 points -110') }));

function renderFlow(mode: 'demo' | 'live' = 'demo') {
  const params = new URLSearchParams({ sport: 'NBA', tz: 'America/Phoenix', date: '2026-02-26', mode });
  window.history.replaceState({}, '', `/?${params.toString()}`);
  return render(
    <NervousSystemProvider>
      <TrackSlipInput onTracked={() => undefined} onOpenDraft={() => undefined} onTrySample={async () => undefined} sampleLoading={false} />
      <OpenTicketsPanel mode={mode} />
    </NervousSystemProvider>
  );
}

describe('Track slip flow', () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
    cleanup();
  });

  it('tracks via verify screen and applies edits before saving', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    renderFlow('demo');
    fireEvent.change(screen.getByLabelText('Paste slip'), { target: { value: 'NBA Jayson Tatum over 29.5 points -110\nAccount ID: KEEP-THIS-LOCAL' } });
    fireEvent.click(screen.getByRole('button', { name: 'Track slip' }));

    await waitFor(() => expect(screen.getByText('Verify tracked slip')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('line-1'), { target: { value: '30.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm & track' }));

    await waitFor(() => expect(listTrackedTickets()).toHaveLength(1));
    expect(listTrackedTickets()[0]?.legs[0]?.threshold).toBe(30.5);
    expect(listTrackedTickets()[0]?.rawSlipText).toBe('');
    expect(localStorage.getItem('rb:tracked-tickets:v1')).not.toMatch(/KEEP-THIS-LOCAL|rawPlayer|rawText/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
