import { z } from 'zod';
import type { SportsDataNflBoxScore } from './nflLiveNormalizer';
import type { TrackedTicketLeg } from '@/src/core/track/types';

const team = z.string().regex(/^[A-Z]{2,3}$/);
const positiveId = z.number().int().positive();
export const pilotDate = z.string().date();
export const pilotGame = z.object({
  id: positiveId,
  scoreId: positiveId,
  gameKey: z.string().regex(/^[A-Za-z0-9-]{1,20}$/),
  date: pilotDate,
  away: team,
  home: team,
}).strict();
export type PilotGame = z.infer<typeof pilotGame>;

export const pilotSelection = z.object({
  player: z.string().trim().min(2).max(80).regex(/^[\p{L}\p{M} .’'\-]+$/u),
  line: z.number().min(0).max(500).refine(n => Number.isInteger(n * 2)),
  ladder: z.boolean(),
}).strict().refine(s => !s.ladder || Number.isInteger(s.line));
export type PilotSelection = z.infer<typeof pilotSelection>;

export const pilotRequest = z.object({ game: pilotGame, selection: pilotSelection }).strict();

export const pilotResult = z.discriminatedUnion('state', [
  z.object({ state: z.literal('unknown'), reason: z.enum(['event', 'player', 'stale', 'provider', 'feed_game_state', 'feed_yards']) }),
  z.object({ state: z.literal('not_started') }),
  z.object({
    state: z.enum(['active', 'final_awaiting_grade']),
    playerId: positiveId,
    yards: z.number().int(),
    verification: z.literal('provider_reported'),
    observedAt: z.string().datetime(),
    clock: z.object({ quarter: z.number().int().min(1).max(4), timeRemainingSec: z.number().int().min(0).max(900), observedAt: z.string().datetime() }).optional(),
  }),
]);
export type PilotResult = z.infer<typeof pilotResult>;
export const liveFreshnessMs = 90_000;

export function selectionForPilot(leg: TrackedTicketLeg): PilotSelection | null {
  if (leg.league !== 'NFL' || leg.marketType !== 'receiving_yards' || leg.direction !== 'over' ||
      leg.unsupportedMarket || leg.contractSide || leg.directionObserved === false || leg.thresholdObserved === false) return null;
  const result = pilotSelection.safeParse({ player: leg.player, line: leg.threshold, ladder: leg.ladder === true });
  return result.success ? result.data : null;
}

export function parsePilotGame(raw: unknown, date: string): PilotGame | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const day = typeof s.Day === 'string' ? s.Day.slice(0, 10) : null;
  if (day !== date || s.Deleted === true || s.Status === 'Canceled' || s.Status === 'Postponed') return null;
  const data = pilotGame.safeParse({ id: s.GlobalGameID, scoreId: s.ScoreID, gameKey: s.GameKey, date, away: s.AwayTeam, home: s.HomeTeam });
  return data.success && data.data.home !== data.data.away ? data.data : null;
}

const eastern = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function easternWallClock(ms: number): string {
  const p = Object.fromEntries(eastern.formatToParts(ms).map(part => [part.type, part.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

// SportsDataIO's Updated field is Eastern. Ambiguous or impossible DST wall
// times fail closed; retrieval time never stands in for observation time.
export function parsePilotObservedAt(value: unknown): number | undefined {
  if (typeof value !== 'string' || !pilotDate.safeParse(value.slice(0, 10)).success) return;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : undefined;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/.test(value)) return;
  const candidates = ['-04:00', '-05:00'].map(offset => Date.parse(value + offset))
    .filter(ms => Number.isFinite(ms) && easternWallClock(ms) === value.slice(0, 19));
  return candidates.length === 1 ? candidates[0] : undefined;
}

const nameKey = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

export function evaluateNflPilot(box: SportsDataNflBoxScore, game: PilotGame, selection: PilotSelection, now: number): PilotResult {
  const score = box?.Score;
  const actual = parsePilotGame(score, game.date);
  if (!score || !actual || actual.id !== game.id || actual.scoreId !== game.scoreId || actual.gameKey !== game.gameKey ||
      actual.away !== game.away || actual.home !== game.home) return { state: 'unknown', reason: 'event' };
  if (score.Status === 'Scheduled') return { state: 'not_started' };
  const live = score.Status === 'InProgress';
  const final = score.Status === 'Final' || score.Status === 'F/OT';
  if (!live && !final) return { state: 'unknown', reason: 'feed_game_state' };
  const players = Array.isArray(box.PlayerGames) ? box.PlayerGames.filter(row =>
    row && typeof row.Name === 'string' && nameKey(row.Name) === nameKey(selection.player)) : [];
  const player = players.length === 1 ? players[0] : undefined;
  if (!player || !positiveId.safeParse(player.PlayerID).success ||
      (player.Team !== game.away && player.Team !== game.home) ||
      (player.GlobalGameID != null && player.GlobalGameID !== game.id) ||
      player.GameKey !== game.gameKey) {
    return { state: 'unknown', reason: 'player' };
  }
  const yards = player.ReceivingYards;
  const observed = parsePilotObservedAt(player.Updated);
  if (typeof yards !== 'number' || !Number.isInteger(yards)) return { state: 'unknown', reason: 'feed_yards' };
  if (observed == null || !Number.isFinite(now) || observed > now ||
      (live && now - observed > liveFreshnessMs)) return { state: 'unknown', reason: 'stale' };
  const remaining = typeof score.TimeRemaining === 'string' ? /^(\d{1,2}):([0-5]\d)$/.exec(score.TimeRemaining) : null;
  const quarter = /^[1-4]$/.test(String(score.Quarter)) ? Number(score.Quarter) : undefined;
  const seconds = remaining ? Number(remaining[1]) * 60 + Number(remaining[2]) : undefined;
  const clockObserved = parsePilotObservedAt(score.LastUpdated);
  const clock = live && quarter !== undefined && seconds !== undefined && seconds <= 900 &&
    clockObserved !== undefined && clockObserved <= now && now - clockObserved <= liveFreshnessMs
    ? { quarter, timeRemainingSec: seconds, observedAt: new Date(clockObserved).toISOString() } : undefined;
  return {
    state: live ? 'active' : 'final_awaiting_grade',
    playerId: player.PlayerID as number,
    // Recency and an exact match do not corroborate the stat. Never calculate
    // distance to the line from this single-source sample.
    yards, verification: 'provider_reported',
    observedAt: new Date(observed).toISOString(),
    clock,
  };
}
