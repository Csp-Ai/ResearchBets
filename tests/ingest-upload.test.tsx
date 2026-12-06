// @vitest-environment jsdom

import React from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createWorker } from 'tesseract.js';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import IngestionPage from '@/app/(product)/ingest/page';
import { listTrackedTickets } from '@/src/core/track/store';
import { DraftSlipStore } from '@/src/core/slips/draftSlipStore';
import { renderWithProviders } from '@/src/test-utils/renderWithProviders';

const push = vi.fn();
const { fixtureImages } = vi.hoisted(() => ({fixtureImages: [] as string[]}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => ({ get: () => null })
}));
vi.mock('tesseract.js', () => ({
  createWorker: vi.fn(async (_lang: string, _oem: number, options: { logger?: (input: { status: string; progress: number }) => void }) => ({
    recognize: vi.fn(async (image: string | File) => {
      if (image instanceof File ? image.name === 'blurred.png' : image === 'blob:blurred.png') throw new Error('unreadable image');
      options.logger?.({ status: 'recognizing text', progress: 0.42 });
      return { data: { text: fixtureImages.shift() ?? 'Jayson Tatum over 22.5 points -110' } };
    }),
    terminate: vi.fn(async () => undefined)
  }))
}));

describe('screenshot-first ResearchBets ingestion', () => {
  beforeEach(() => {
    push.mockReset();
    fixtureImages.length = 0;
    window.sessionStorage.clear();
    window.localStorage.clear();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unexpected network request in local import'); }));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('presents screenshot-first upload and manual-paste alternatives', () => {
    renderWithProviders(<IngestionPage />);
    expect(screen.getByRole('button', { name: 'Upload Your Parlay' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Take a picture' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Build manually' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Paste ticket' }));
    expect(screen.getByRole('button', { name: 'Review extracted ticket' })).toBeTruthy();
  });

  it('opens Partial Research with confirmed Kalshi selections while preserving the declared count', async () => {
    const players = ['Test Team Alpha', 'Test Team Bravo', 'Test Team Charlie', 'Test Team Delta'];
    renderWithProviders(<IngestionPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste ticket' }));
    fireEvent.change(screen.getByPlaceholderText(/paste each leg on a new line/i), {
      target: { value: ['Kalshi','10 MARKET COMBO','COST $12.40','MAX PAYOUT $1,234.56',
        'NFL','Ticket ID: PRIVATE-TEST-0719','Test Team Alpha to win 60%','Test Team Bravo to win 64%',
        'Test Team Charlie to win 68%','Test Team Delta to win 72%'].join('\n') }
    });
    fireEvent.click(screen.getByRole('button',{name:'Review extracted ticket'}));
    await waitFor(() => expect(screen.getByText(/Your Ticket · 4 legs/)).toBeTruthy());
    expect(screen.getByText(/4 of 10 (?:declared )?selections/)).toBeTruthy();
    expect(screen.getByText(/Screenshot contract quote: 60%/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Confirm leg 1/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Open Partial Research' }));
    expect(push).toHaveBeenCalledWith(expect.stringContaining('/stress-test'));
    const draft = DraftSlipStore.getState();
    expect(draft.legs).toHaveLength(1);
    expect(JSON.stringify(draft)).not.toContain('PRIVATE-TEST-0719');
    expect(draft.legs[0]?.odds).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    expect(draft.ingestion).toMatchObject({
      rawExtractedText: '',
      analysisMode: 'incomplete', recognizedLegCount: 4,
      ticketMetadata: { declaredLegCount: 10, cost: 12.4, statedMaxPayout: 1234.56 },
      confirmedLegs: [{ player: players[0], quotedContractPercent: 60, contractSide: 'yes' }]
    });
  });

  it('opens Research-Only X-Ray for a complete prediction-contract screenshot', async () => {
    renderWithProviders(<IngestionPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste ticket' }));
    fireEvent.change(screen.getByPlaceholderText(/paste each leg on a new line/i), {
      target:{value:'Kalshi\n1 MARKET COMBO\nNBA\nRed Team at Test Team\nTest Team to win 75%'}
    });
    fireEvent.click(screen.getByRole('button',{name:'Review extracted ticket'}));
    await waitFor(() => expect(screen.getByText(/Your Ticket · 1 legs/)).toBeTruthy());
    expect(screen.getByText(/Research-Only X-Ray: specialized ticket pricing/)).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: /Confirm leg 1/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Analyze My Ticket' }));
    expect(push).toHaveBeenCalledWith(expect.stringContaining('/stress-test'));
    expect(DraftSlipStore.getState().ingestion?.analysisMode).toBe('research_only');
  });

  it('warns about repeated OCR candidates without silently deleting either leg', async () => {
    renderWithProviders(<IngestionPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste ticket' }));
    fireEvent.change(screen.getByPlaceholderText(/paste each leg on a new line/i), {
      target: { value: 'Jayson Tatum over 29.5 points -110\nJayson Tatum over 29.5 points -110' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Review extracted ticket' }));
    await waitFor(() => expect(screen.getByText(/Your Ticket · 2 legs/)).toBeTruthy());
    expect(screen.getByText(/Possible duplicate of leg 1/)).toBeTruthy();
    expect(screen.getAllByRole('button',{name:'Remove row'})).toHaveLength(2);
    expect(screen.getAllByRole('checkbox',{name:/Confirm leg/})).toHaveLength(2);
  });

  it('requires explicit direction and threshold corrections when OCR did not observe them', async () => {
    renderWithProviders(<IngestionPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste ticket' }));
    fireEvent.change(screen.getByPlaceholderText(/paste each leg on a new line/i), {target: {value:'NBA Jayson Tatum points'}});
    fireEvent.click(screen.getByRole('button',{name:'Review extracted ticket'}));
    await waitFor(() => expect(screen.getByText(/Your Ticket · 1 legs/)).toBeTruthy());
    expect(screen.getByText(/Direction was not visible/)).toBeTruthy();
    expect(screen.getByRole('checkbox',{name:/Confirm leg 1/})).toHaveProperty('disabled',true);
    const leg = screen.getByRole('region',{name:'Leg 1'});
    const direction = leg.querySelectorAll('select')[2];
    // Direction and threshold are visibly unresolved rather than guessed.
    expect((leg.querySelector('input[type="number"]') as HTMLInputElement).value).toBe('');
    expect(direction?.value).toBe('');
  });

  it('keeps partial OCR visible and requires acknowledgment of missing screenshot evidence', async () => {
    renderWithProviders(<IngestionPage />);
    const input = document.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [
      new File(['first'], 'one.png', { type:'image/png' }),
      new File(['unreadable'], 'blurred.png', { type:'image/png' })
    ] } });
    await waitFor(() => expect(screen.getByText(/Your Ticket · 1 legs/)).toBeTruthy());
    expect(screen.getByText(/Could not read screenshot 2/)).toBeTruthy();
    expect(screen.getByRole('checkbox', {name:/I reviewed the unreadable screenshot/})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Analyze My Ticket'}));
    expect(screen.getByText(/Some screenshots could not be read. Compare them/)).toBeTruthy();
    const calls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(calls.filter((path) => path.includes('/api/slips/parseText'))).toHaveLength(0);
  });

  it('keeps a second screenshot import separate but preserves identity for a crop and row edit', async () => {
    const originalUrl = globalThis.URL;
    class PreviewURL extends originalUrl {
      static createObjectURL(file: Blob) { return 'blob:' + (file as File).name; }
      static revokeObjectURL() {}
    }
    vi.stubGlobal('URL', PreviewURL);
    fixtureImages.push('NBA Jayson Tatum over 22.5 points -110', 'NBA Jayson Tatum over 23.5 points -110',
      'NBA Jayson Tatum over 30.5 points -110');
    renderWithProviders(<IngestionPage />);
    const upload = (label: string, name: string) => fireEvent.change(screen.getByLabelText(label), {
      target: { files: [new File(['synthetic'], name, { type: 'image/png' })] },
    });
    const save = async (threshold: number) => {
      await waitFor(() => expect(screen.getByRole('spinbutton')).toHaveProperty('value', String(threshold)));
      const leg = screen.getByRole('region', { name: 'Leg 1' });
      fireEvent.change(leg.querySelector('select')!, { target: { value: 'NBA' } });
      fireEvent.click(screen.getByRole('checkbox', { name: /I checked all 1 selections/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Open Pulse' }));
      const url = new URL(push.mock.lastCall![0], 'http://localhost');
      return {
        id: url.searchParams.get('ticketId'),
        slip: url.searchParams.get('slip_id'),
        trace: url.searchParams.get('trace_id'),
      };
    };
    upload('Select screenshots', 'first.png');
    const first = await save(22.5);
    expect(first.id).toBeTruthy();
    fireEvent.click(screen.getByText('View or replace screenshots (1)'));
    fireEvent.click(screen.getByRole('button', { name: 'Replace image 1' }));
    upload('Select cropped screenshot', 'crop.png');
    expect(await save(23.5)).toEqual(first);
    expect(listTrackedTickets()).toHaveLength(1);
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '24.5' } });
    expect(await save(24.5)).toEqual(first);

    upload('Select screenshots', 'second.png');
    const second = await save(30.5);
    expect(second.id).not.toBe(first.id);
    expect(second.slip).not.toBe(first.slip);
    expect(second.trace).not.toBe(first.trace);
    expect(listTrackedTickets().map(ticket => [ticket.ticketId, ticket.legs[0]?.threshold]))
      .toEqual(expect.arrayContaining([[first.id, 24.5], [second.id, 30.5]]));
    expect(listTrackedTickets()).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps both screenshots and tracks which one produced each leg', async () => {
    renderWithProviders(<IngestionPage />);
    const input = document.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [
      new File(['screen-one'], 'one.png', { type: 'image/png' }),
      new File(['screen-two'], 'two.png', { type: 'image/png' })
    ] } });
    await waitFor(() => expect(screen.getByText(/Your Ticket · 2 legs/)).toBeTruthy());
    expect(screen.getByText('Source: screenshot 1')).toBeTruthy();
    expect(screen.getByText('Source: screenshot 2')).toBeTruthy();
    expect(screen.getByText(/Possible duplicate of leg 1/)).toBeTruthy();
    const calls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(calls.filter((path) => path.includes('/api/slips/parseText'))).toHaveLength(0);
    expect(calls.some((path) => path.includes('/api/bettor-memory/upload'))).toBe(false);
  });

  it('reviews matching combo pages as one candidate and still requires confirmation', async () => {
    fixtureImages.push(
      ['Combo • 4 Markets', 'NBA', 'Red Team at Blue Team', 'Blue Team to win —',
        'Green Team at Gold Team', '[] Gold Team to win 42%',
        'Pink Team at Gray Team', '@ Gray Team to win 41%'].join('\n'),
      ['Combo • 4 Markets', 'NBA', 'Green Team at Gold Team', '7] Gold Team to win 42%',
        'Pink Team at Gray Team', '® Gray Team to win 43%',
        'Black Team at White Team', '& White Team to win 39%'].join('\n')
    );
    renderWithProviders(<IngestionPage />);
    fireEvent.change(screen.getByLabelText('Select screenshots'), { target: { files: [
      new File(['first'], 'first.png', { type: 'image/png' }),
      new File(['second'], 'second.png', { type: 'image/png' })
    ] } });
    await screen.findByText(/Your Ticket · 4 legs/);
    expect(screen.getByText(/2 matching selections overlapped across screenshots/)).toBeTruthy();
    expect(screen.queryByText(/Screenshot contract quote: 41%|Screenshot contract quote: 43%/)).toBeNull();
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: /I checked all 4 selections/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Analyze My Ticket' }));
    expect(push).toHaveBeenCalledWith(expect.stringContaining('/stress-test'));
    expect(DraftSlipStore.getState().ingestion).toMatchObject({
      analysisMode: 'research_only', recognizedLegCount: 4, ticketMetadata: { declaredLegCount: 4 }
    });
  });

  it('keeps parsed selections linked to their images after text correction', async () => {
    renderWithProviders(<IngestionPage />);
    fireEvent.change(screen.getByLabelText('Select screenshots'), { target: { files: [
      new File(['first'], 'one.png', { type: 'image/png' }),
      new File(['second'], 'two.png', { type: 'image/png' })
    ] } });
    await screen.findByText(/Your Ticket · 2 legs/);
    fireEvent.click(screen.getByRole('button', { name: 'Edit extracted text' }));
    fireEvent.change(screen.getByLabelText('Text from screenshot 2'), { target: { value: 'Corrected leg over 5.5 assists' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review extracted ticket' }));
    await screen.findByText(/Your Ticket · 2 legs/);
    expect(screen.getByText('Source: screenshot 1')).toBeTruthy();
    expect(screen.getByText('Source: screenshot 2')).toBeTruthy();
    await screen.findByDisplayValue('Corrected leg');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('replaces an unreadable screenshot with its crop and preserves the other image index', async () => {
    const originalUrl = globalThis.URL;
    class PreviewURL extends originalUrl {
      static createObjectURL(file: Blob) { return 'blob:' + (file as File).name; }
      static revokeObjectURL() {}
    }
    vi.stubGlobal('URL', PreviewURL);
    vi.mocked(createWorker).mockClear();
    renderWithProviders(<IngestionPage />);
    fireEvent.change(screen.getByLabelText('Select screenshots'), { target: { files: [
      new File(['first'], 'one.png', { type: 'image/png' }),
      new File(['unreadable'], 'blurred.png', { type: 'image/png' })
    ] } });
    // The OCR mock recognizes the name through the object URL.
    await screen.findByText(/Could not read screenshot 2/);
    expect(screen.getByRole('button', { name: 'Retry OCR' })).toBeTruthy();
    fireEvent.click(screen.getByText('View or replace screenshots (2)'));
    fireEvent.click(screen.getByRole('button', { name: 'Replace image 2' }));
    fireEvent.change(screen.getByLabelText('Select cropped screenshot'), { target: { files: [
      new File(['cropped'], 'crop.png', { type: 'image/png' })
    ] } });
    await screen.findByText(/Your Ticket · 2 legs/);
    expect(screen.getByText('Source: screenshot 1')).toBeTruthy();
    expect(screen.getByText('Source: screenshot 2')).toBeTruthy();
    expect(vi.mocked(createWorker)).toHaveBeenCalledTimes(3);
  });

  it('extracts locally without uploading the original unless opted in', async () => {
    renderWithProviders(<IngestionPage />);
    const input = document.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    fixtureImages.push('Jayson Tatum over 22.5 points -110\nAccount ID: PRIVATE-SCREEN-227');
    const file = new File(['dummy'], 'slip.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit extracted text' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Edit extracted text' }));
    expect(screen.getByDisplayValue(/Jayson Tatum over 22.5 points/)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Your Ticket · 1 legs/)).toBeTruthy());
    expect(screen.getByRole('checkbox', { name: /Confirm leg 1/ })).toHaveProperty('disabled', true);
    const calls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(calls.some((path) => path.includes('/api/bettor-memory/upload'))).toBe(false);
    expect(calls.some((path) => path.includes('/api/slips/parseText'))).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});
