// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import LoginPage from '@/app/(product)/login/page';
import { getSupabaseBrowserClient } from '@/src/core/supabase/browser';
import { createBrowserClient } from '@supabase/ssr';
import { ResearchBetsProof } from '@/src/components/review/ResearchBetsProof';
import { emitHabitStageView } from '@/src/core/analytics/habitLoop';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@supabase/ssr', () => ({ createBrowserClient: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('keeps account sign-in and direct browser backend off in the private walkthrough', () => {
  vi.stubEnv('NEXT_PUBLIC_BENDER_WALKTHROUGH', '1');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fixture.invalid');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'fixture-only');
  render(<LoginPage />);
  expect(screen.getByRole('heading', { name: 'App sign-in is off in this walkthrough' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Send magic link' })).toBeNull();
  expect(getSupabaseBrowserClient()).toBeNull();
  expect(createBrowserClient).not.toHaveBeenCalled();
});

it('keeps the usual app sign-in UI outside the walkthrough', () => {
  vi.stubEnv('NEXT_PUBLIC_BENDER_WALKTHROUGH', '');
  render(<LoginPage />);
  expect(screen.getByRole('button', { name: 'Send magic link' })).toBeTruthy();
});

it('does not attempt client lifecycle telemetry or calibration in the private walkthrough', async () => {
  vi.stubEnv('NEXT_PUBLIC_BENDER_WALKTHROUGH', '1');
  const send = vi.fn();
  vi.stubGlobal('fetch', send);
  render(<ResearchBetsProof />);
  await emitHabitStageView({ pathname: '/pulse', stage: 'pulse', spine: {} });
  expect(send).not.toHaveBeenCalled();
});
