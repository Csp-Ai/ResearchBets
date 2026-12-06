/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ControlPageClient } from '@/app/(product)/control/ControlPageClient';

const { runReviewIngestionMock } = vi.hoisted(() => ({ runReviewIngestionMock: vi.fn() }));

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a>
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('tab=review')
}));

vi.mock('@/src/hooks/useDraftSlip', () => ({
  useDraftSlip: () => ({ slip: [], slip_id: 'draft-slip-1', trace_id: 'draft-trace-1' })
}));

vi.mock('@/src/components/nervous/NervousSystemContext', () => ({
  useNervousSystem: () => ({ mode: 'live', trace_id: 'nervous-trace-1', toHref: (path: string, query?: { entry?: string }) => path + (query?.entry ? '?entry=' + query.entry : '') })
}));

vi.mock('@/src/components/cockpit/CockpitHeader', () => ({
  CockpitHeader: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>
}));

vi.mock('@/src/components/cockpit/CockpitShell', () => ({
  CockpitShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>
}));

vi.mock('@/src/components/ui/AliveEmptyState', () => ({
  AliveEmptyState: ({ title }: { title: string }) => <div>{title}</div>
}));

vi.mock('@/src/core/trace/shareHref', () => ({
  buildShareRunHref: () => 'https://example.test/share'
}));

vi.mock('@/src/core/control/reviewIngestion', async () => {
  const actual = await vi.importActual<typeof import('@/src/core/control/reviewIngestion')>('@/src/core/control/reviewIngestion');
  return {
    ...actual,
    runReviewIngestion: runReviewIngestionMock
  };
});

vi.mock('@/src/core/pipeline/runSlip', () => ({ runSlip: vi.fn() }));
vi.mock('@/src/core/run/researchRunDTO', () => ({ toResearchRunDTOFromRun: vi.fn() }));
vi.mock('@/src/core/run/store', () => ({
  runStore: {
    listRuns: vi.fn(async () => [{ trace_id: 'latest-trace-1' }]),
    getRun: vi.fn(async () => ({ id: 'run-1' }))
  }
}));

describe('Control real-slip privacy', () => {
  afterEach(cleanup);
  beforeEach(() => { runReviewIngestionMock.mockReset(); });

  it('sends real slips to the on-device Autopsy entry rather than the legacy pipeline', () => {
    render(<ControlPageClient />);
    expect(screen.getByRole('link', { name: 'Review an old slip' }).getAttribute('href')).toBe('/ingest?entry=autopsy');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(document.querySelector('input[type=file]')).toBeNull();
    expect(runReviewIngestionMock).not.toHaveBeenCalled();
  });

  it('only sends the labelled synthetic fixture from Control', async () => {
    runReviewIngestionMock.mockRejectedValue(new Error('Fixture temporarily unavailable.'));
    render(<ControlPageClient />);
    fireEvent.click(screen.getByRole('button', { name: 'Run demo sample review' }));
    await waitFor(() => expect(runReviewIngestionMock.mock.calls[0]?.[0]).toMatchObject({
      mode: 'demo', sourceHint: 'demo', inputLabel: 'Sample review (demo)',
    }));
    expect(runReviewIngestionMock.mock.calls[0]?.[0]).not.toHaveProperty('continuity');
    expect(await screen.findByText('Demo review unavailable.')).toBeTruthy();
  });
});
