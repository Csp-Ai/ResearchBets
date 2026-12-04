import { unstable_cache } from 'next/cache';
import { NextResponse } from 'next/server';

import { ALIAS_KEYS, CANONICAL_KEYS } from '@/src/core/env/keys';
import { resolveWithAliases } from '@/src/core/env/read.server';
import { getProviderRegistry } from '@/src/core/providers/registry.server';
import type { TodayPayload, TodayLeague } from '@/src/core/today/types';
import { scheduleEvidence } from '@/src/core/evidence/benderEvidence';
import { localDay, verifiedScheduleEvents } from '@/src/core/sports/schedule';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Schedule-only read of ResearchBets' canonical odds provider. This deliberately
// does not depend on player-prop subscription coverage, model data, or the
// full /api/today viability threshold.
const SPORTS: Record<string, string> = {
  NBA: 'basketball_nba',
  NFL: 'americanfootball_nfl',
  NHL: 'icehockey_nhl',
  MLB: 'baseball_mlb',
  UFC: 'mma_mixed_martial_arts',
};
const FRESH_SECONDS = 600;
const MAX_AGE_MS = 15 * 60_000;
type Snapshot = {
  events: Parameters<typeof verifiedScheduleEvents>[0];
  generatedAt: string;
};
const inflight = new Map<string, Promise<Snapshot>>();
let cooldownUntil = 0;
let lastFailure: unknown;

const readSchedule = unstable_cache(async (sport: string): Promise<Snapshot> => {
  if (Date.now() < cooldownUntil) throw lastFailure;
  const provider = getProviderRegistry().oddsProvider;
  if (provider.id !== 'the-odds-api') throw new Error('provider_degraded');
  try {
    const result = await provider.fetchEvents({ sport, fresh: true });
    if (result.fallbackReason || !Array.isArray(result.events)) throw new Error('provider_degraded');
    return { events: result.events, generatedAt: new Date().toISOString() };
  } catch (error) {
    const failure = error as { status?: number; retryAfterMs?: number };
    if (failure?.status === 429) {
      lastFailure = error;
      cooldownUntil = Date.now() + (failure.retryAfterMs ?? 60_000);
    }
    throw error;
  }
}, ['researchbets-schedule-v1'], { revalidate: FRESH_SECONDS });

function loadSchedule(sport: string): Promise<Snapshot> {
  const existing = inflight.get(sport);
  if (existing) return existing;
  const pending = readSchedule(sport).finally(() => inflight.delete(sport));
  inflight.set(sport, pending);
  return pending;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const sport = (params.get('sport') ?? '').toUpperCase();
  if (!Object.prototype.hasOwnProperty.call(SPORTS, sport)) {
    return NextResponse.json({ ok: false, reason: 'unsupported_sport' }, { status: 400 });
  }
  const timeZone = params.get('tz') || 'America/Phoenix';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    return NextResponse.json({ ok: false, reason: 'invalid_timezone' }, { status: 400 });
  }
  const date = params.get('date') || localDay(timeZone);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
    return NextResponse.json({ ok: false, reason: 'invalid_date' }, { status: 400 });
  }
  try {
    const apiKey = resolveWithAliases(CANONICAL_KEYS.ODDS_API_KEY, ALIAS_KEYS[CANONICAL_KEYS.ODDS_API_KEY]);
    if (!apiKey) throw new Error('provider_not_configured');
    const requestedAt = Date.now();
    const { events, generatedAt } = await loadSchedule(SPORTS[sport]!);
    const generatedMs = Date.parse(generatedAt);
    if (!Number.isFinite(generatedMs) || generatedMs > Date.now() || Date.now() - generatedMs > MAX_AGE_MS) throw new Error('schedule_expired');
    const mode = generatedMs < requestedAt ? 'cache' : 'live';
    const data: TodayPayload = {
      mode,
      generatedAt,
      intent: { mode: 'live', date, tz: timeZone, sport },
      effective: { mode, reason: 'schedule_only' },
      provenance: { mode, reason: 'schedule_only', generatedAt },
      leagues: [sport as TodayLeague],
      games: verifiedScheduleEvents(events, sport as TodayLeague, timeZone, date, generatedMs),
      board: [],
      reason: 'schedule_only',
    };
    return NextResponse.json({ ok: true, data, evidence: scheduleEvidence({ sport, date, timeZone, generatedAt, mode, count: data.games.length }) }, {
      headers: { 'Cache-Control': 'private, max-age=0, no-cache' },
    });
  } catch (error) {
    const reason = error instanceof Error && error.message === 'provider_not_configured'
      ? 'schedule_provider_not_configured' : 'schedule_provider_unavailable';
    return NextResponse.json({ ok: false, reason, data: null, evidence: scheduleEvidence({ sport, date, timeZone, reason }) }, {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
