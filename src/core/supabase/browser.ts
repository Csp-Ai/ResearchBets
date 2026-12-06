'use client';

import { createBrowserClient } from '@supabase/ssr';

import { CANONICAL_KEYS } from '@/src/core/env/keys';

let browserClient: ReturnType<typeof createBrowserClient> | null = null;

const getPublicEnv = () => {
  const url = process.env[CANONICAL_KEYS.NEXT_PUBLIC_SUPABASE_URL]?.trim() || null;
  const anonKey = process.env[CANONICAL_KEYS.NEXT_PUBLIC_SUPABASE_ANON_KEY]?.trim() || null;
  return { url, anonKey };
};

export const getSupabaseBrowserClient = () => {
  if (typeof window === 'undefined') {
    throw new Error('Supabase browser client is only available in the browser runtime.');
  }

  // The device walkthrough must never initialize the direct browser backend.
  if (process.env.NEXT_PUBLIC_BENDER_WALKTHROUGH === '1') return null;
  if (browserClient) return browserClient;

  const { url, anonKey } = getPublicEnv();
  if (!url || !anonKey) return null;

  browserClient = createBrowserClient(url, anonKey);
  return browserClient;
};
