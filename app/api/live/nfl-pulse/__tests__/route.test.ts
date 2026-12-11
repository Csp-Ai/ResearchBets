import { afterEach, expect, it, vi } from 'vitest';
import { GET, POST } from '../route';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const game = { id: 91, scoreId: 93, gameKey: 'game-key', date: '2026-12-06', away: 'SEA', home: 'ARI' };
const path = 'https://protected.example/api/live/nfl-pulse';
const input = { game, selection: { player: 'Example Receiver', line: 49.5, ladder: false } };
const post = (body: object) => POST(new Request(path, { method: 'POST', body: JSON.stringify(body) }));

it('cannot call a provider in production even when the feature flag is enabled', async () => {
  vi.stubEnv('VERCEL_ENV', 'production'); vi.stubEnv('PULSE_NFL_PILOT_LIVE', '1');
  vi.stubEnv('SPORTSDATA_API_KEY', 'fixture');
  const provider = vi.fn();
  vi.stubGlobal('fetch', provider);
  expect((await GET(new Request(path + '?date=' + game.date))).status).toBe(503);
  expect((await post(input)).status).toBe(503);
  expect(provider).not.toHaveBeenCalled();
});

it('verifies the chosen game and returns a labeled provider sample with no threshold or grade', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-06T23:00:00Z'));
  vi.stubEnv('VERCEL_ENV', 'preview'); vi.stubEnv('PULSE_NFL_PILOT_LIVE', '1');
  vi.stubEnv('SPORTSDATA_API_KEY', 'fixture');
  const score = { GlobalGameID: 91, GameKey: 'game-key', ScoreID: 93, Day: game.date, AwayTeam: 'SEA', HomeTeam: 'ARI', Status: 'InProgress' };
  const provider = vi.fn(async (url: string) => new Response(JSON.stringify(
    url.includes('ScoresByDate') ? [score, { ...score, ScoreID: 99, GlobalGameID: 99, Day: '2026-12-05' }] : {
      Score: score, PlayerGames: [{ Name: 'Example Receiver', PlayerID: 92, Team: 'SEA', ReceivingYards: 42,
        Updated: '2026-12-06T17:59:59', GlobalGameID: 91, GameKey: 'game-key' }],
    }
  )));
  vi.stubGlobal('fetch', provider);
  const schedule = await GET(new Request(path + '?date=' + game.date));
  expect(await schedule.json()).toEqual({ games: [game] });
  const report = await post(input);
  const observation = await report.json();
  expect(observation).toMatchObject({ state: 'active', yards: 42, verification: 'provider_reported' });
  expect(observation).not.toHaveProperty('needed');
  expect(observation).not.toHaveProperty('grade');
  expect(await (await post({ ...input, game: { ...game, away: 'SF' } })).json()).toEqual({ state: 'unknown', reason: 'event' });
  expect((await post({ ...input, rawText: 'must-not-leave' })).status).toBe(400);
  expect(provider).toHaveBeenCalledTimes(2);
  expect(provider.mock.calls.every(([url]) => !url.includes('fixture') && !url.includes('Receiver'))).toBe(true);
});
