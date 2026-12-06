import { describe, expect, it } from 'vitest';
import { evaluateNflPilot, parsePilotGame, parsePilotObservedAt, pilotRequest, selectionForPilot, type PilotGame } from '../nflPulsePilot';
import type { TrackedTicketLeg } from '@/src/core/track/types';

const game: PilotGame = { id: 10, scoreId: 18, gameKey: 'game-key', date: '2026-12-06', away: 'SEA', home: 'ARI' };
const now = Date.parse('2026-12-06T23:00:00Z');
const score = { GlobalGameID: 10, ScoreID: 18, Day: '2026-12-06T00:00:00', AwayTeam: 'SEA', HomeTeam: 'ARI',
  Status: 'InProgress', GameKey: 'game-key', Quarter: '3', TimeRemaining: '4:03', LastUpdated: '2026-12-06T17:59:55' };
const player = { Name: 'Example Receiver', Team: 'SEA', PlayerID: 11, GlobalGameID: 10, GameKey: 'game-key',
  ReceivingYards: 42, Updated: '2026-12-06T17:59:55' };
const selection = { player: 'Example Receiver', line: 49.5, ladder: false };
const box = { Score: score, PlayerGames: [player] };
const leg: TrackedTicketLeg = { legId: '1', league: 'NFL', player: selection.player, marketType: 'receiving_yards',
  threshold: 49.5, direction: 'over', source: 'screenshot_reviewed', parseConfidence: 'high' };

describe('Pulse NFL receiving-yards pilot', () => {
  it('shows only exact source-backed progress, with a separately timestamped clock', () => {
    expect(parsePilotGame(score, game.date)).toEqual(game);
    expect(evaluateNflPilot(box, game, selection, now)).toMatchObject({
      state: 'active', yards: 42, needed: 8, playerId: 11, observedAt: '2026-12-06T22:59:55.000Z',
      clock: { quarter: 3, timeRemainingSec: 243 },
    });
    const withoutClock = evaluateNflPilot({ ...box, Score: { ...score, TimeRemaining: null } }, game, selection, now);
    expect(withoutClock).toMatchObject({ state: 'active', clock: undefined });
  });

  it('distinguishes strict over from a ladder at the same integer line', () => {
    expect(evaluateNflPilot(box, game, { ...selection, line: 50 }, now)).toMatchObject({ needed: 9 });
    expect(evaluateNflPilot(box, game, { ...selection, line: 50, ladder: true }, now)).toMatchObject({ needed: 8 });
  });

  it.each([{ id: 100 }, { scoreId: 19 }, { gameKey: 'different' }, { date: '2026-12-07' }, { away: 'SF' }, { home: 'MIN' }])(
    'rejects a mismatch even when the player name is present: %j', changes => {
      expect(evaluateNflPilot(box, { ...game, ...changes }, selection, now)).toEqual({ state: 'unknown', reason: 'event' });
    });

  it('rejects near names, duplicate names, wrong player team and cross-event player rows', () => {
    for (const rows of [[{ ...player, Name: 'Other Example Receiver' }], [player, { ...player, PlayerID: 12 }],
      [{ ...player, Team: 'MIN' }], [{ ...player, GlobalGameID: 999 }]]) {
      expect(evaluateNflPilot({ ...box, PlayerGames: rows }, game, selection, now)).toEqual({ state: 'unknown', reason: 'player' });
    }
  });
  it('rejects stale, future or missing observations, and respects Eastern DST', () => {
    for (const Updated of ['2026-12-06T17:57:00', '2026-12-06T18:00:01', null]) {
      expect(evaluateNflPilot({ ...box, PlayerGames: [{ ...player, Updated }] }, game, selection, now)).toEqual({ state: 'unknown', reason: 'stale' });
    }
    expect(parsePilotObservedAt('2026-11-01T01:30:00')).toBeUndefined();
    expect(parsePilotObservedAt('2026-03-08T02:30:00')).toBeUndefined();
    expect(parsePilotObservedAt('2026-09-06T14:30:00')).toBe(Date.parse('2026-09-06T18:30:00Z'));
  });
  it('separates a scheduled start and final stat from official settlement', () => {
    expect(evaluateNflPilot({ ...box, Score: { ...score, Status: 'Scheduled' } }, game, selection, now)).toEqual({ state: 'not_started' });
    for (const ReceivingYards of [42, 50, 55]) {
      expect(evaluateNflPilot({
        Score: { ...score, Status: 'Final', IsClosed: true }, PlayerGames: [{ ...player, ReceivingYards }],
      }, game, selection, now + 86400_000)).toMatchObject({ state: 'final_awaiting_grade', yards: ReceivingYards, clock: undefined });
    }
  });
  it('accepts only reviewed NFL receiving overs and the minimum lookup fields', () => {
    expect(selectionForPilot(leg)).toEqual(selection);
    expect(selectionForPilot({ ...leg, direction: 'under' })).toBeNull();
    expect(selectionForPilot({ ...leg, thresholdObserved: false })).toBeNull();
    expect(selectionForPilot({ ...leg, marketType: 'passing_yards' })).toBeNull();
    expect(pilotRequest.safeParse({ game, selection, rawText: 'not allowed' }).success).toBe(false);
  });
});
