import { NextResponse } from 'next/server';
import { applyRateLimit } from '@/src/core/http/rateLimit';
import { ALIAS_KEYS, CANONICAL_KEYS } from '@/src/core/env/keys';
import { resolveWithAliases } from '@/src/core/env/read.server';
import { evaluateNflPilot, parsePilotGame, pilotDate, pilotRequest } from '@/src/core/live/nflPulsePilot';
import type { SportsDataNflBoxScore } from '@/src/core/live/nflLiveNormalizer';

const base = 'https://api.sportsdata.io/v3';
const minute = 60_000;
const cached = new Map<string, { at: number; data: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
let unavailableUntil = 0;

const response = (body: object, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'no-store' },
});

function config() {
  // Deliberate double gate. Deployment protection must be enabled on the preview
  // before setting this server flag. Production cannot make calls on this route.
  if (process.env.VERCEL_ENV !== 'preview' || process.env.PULSE_NFL_PILOT_LIVE !== '1') return null;
  return resolveWithAliases(CANONICAL_KEYS.SPORTSDATA_API_KEY, ALIAS_KEYS[CANONICAL_KEYS.SPORTSDATA_API_KEY]);
}

async function getStats(path: string, key: string) {
  const now = Date.now();
  const saved = cached.get(path);
  if (saved && now - saved.at < minute) return saved.data;
  const pending = inflight.get(path);
  if (pending) return pending;
  if (now < unavailableUntil || inflight.size >= 4) throw new Error('provider_unavailable');
  const request = (async () => {
    const res = await fetch(base + path, {
      headers: { 'Ocp-Apim-Subscription-Key': key },
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) {
      if (res.status === 429 || res.status === 401 || res.status === 403) unavailableUntil = Date.now() + minute;
      throw new Error('provider_unavailable');
    }
    const data: unknown = await res.json();
    cached.delete(path);
    if (cached.size >= 32) cached.delete(cached.keys().next().value!);
    cached.set(path, { at: Date.now(), data });
    return data;
  })();
  inflight.set(path, request);
  try { return await request; } finally { inflight.delete(path); }
}

const months = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
function dateInPilot(value: unknown) {
  const parsed = pilotDate.safeParse(value);
  if (!parsed.success) return null;
  const delta = Date.parse(parsed.data) - Date.now();
  return delta > -15 * 86_400_000 && delta < 8 * 86_400_000 ? parsed.data : null;
}

export async function GET(request: Request) {
  const key = config();
  if (!key) return response({ error: 'NFL live lookup is not enabled on this deployment.' }, 503);
  const limited = applyRateLimit(request, { route: 'nfl-pulse:games', limit: 5 });
  if (limited) return limited;
  const date = dateInPilot(new URL(request.url).searchParams.get('date'));
  if (!date) return response({ error: 'Choose an Eastern game date within the pilot window.' }, 400);
  try {
    const [year, month, day] = date.split('-');
    const raw = await getStats('/nfl/scores/json/ScoresByDate/' + year + '-' + months[Number(month) - 1] + '-' + day, key);
    if (!Array.isArray(raw)) return response({ error: 'NFL schedule unavailable.' }, 503);
    const games = raw.flatMap(item => {
      const game = parsePilotGame(item, date);
      return game ? [game] : [];
    });
    return response({ games: games.filter(game => games.filter(other => other.id === game.id || other.scoreId === game.scoreId).length === 1).slice(0, 24) });
  } catch {
    return response({ error: 'NFL schedule unavailable.' }, 503);
  }
}

export async function POST(request: Request) {
  const key = config();
  if (!key) return response({ state: 'unknown', reason: 'provider' }, 503);
  const limited = applyRateLimit(request, { route: 'nfl-pulse:progress', limit: 8 });
  if (limited) return limited;
  const parsed = pilotRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !dateInPilot(parsed.data.game.date)) return response({ state: 'unknown', reason: 'event' }, 400);
  const { game, selection } = parsed.data;
  try {
    // Exact event identity is revalidated from the same box supplying the player
    // stats, never inferred from OCR teams, the current week, or freshness of a cache.
    const raw = await getStats('/nfl/stats/json/BoxScoreByScoreIDV3/' + game.scoreId, key);
    return response(evaluateNflPilot(raw as SportsDataNflBoxScore, game, selection, Date.now()));
  } catch {
    return response({ state: 'unknown', reason: 'provider' }, 503);
  }
}
