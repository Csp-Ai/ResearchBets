import { afterEach, expect, it, vi } from 'vitest';
import { GET, POST } from '../route';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

// Only cumulative yards and completed-play clocks are from the official gamebook.
// IDs, wall-clock timestamps and SportsDataIO-shaped responses are synthetic;
// this is not a capture from SportsDataIO Replay or evidence of feed entitlement.
// https://static.www.nfl.com/image/upload/v1757060603/gamecenter/f5908b6d-311e-11f0-b670-ae1250fadad1.pdf
const date = '2025-09-04';
const endpoint = 'https://fixture.invalid/api/live/nfl-pulse';
const game = { id: 3001, scoreId: 3017, gameKey: 'qa-opening-night', date, away: 'DAL', home: 'PHI' };
const score = { GlobalGameID: game.id, ScoreID: game.scoreId, GameKey: game.gameKey,
  Day: date, AwayTeam: game.away, HomeTeam: game.home };
const selection = { player: 'CeeDee Lamb', line: 99.5, ladder: false };

it('replays a real negative reception without calling an unverified line or grading the final', async () => {
  vi.useFakeTimers();
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('PULSE_NFL_PILOT_LIVE', '1');
  vi.stubEnv('SPORTSDATA_API_KEY', 'fixture-only');

  let frame = { yards: 100, clock: '1:46', observed: '2025-09-04T22:40:00-04:00', status: 'InProgress' };
  const scheduleUrl = 'https://api.sportsdata.io/v3/nfl/scores/json/ScoresByDate/2025-SEP-04';
  const boxUrl = 'https://api.sportsdata.io/v3/nfl/stats/json/BoxScoreByScoreIDV3/3017';
  const fetchFixture = vi.fn(async (url: string) => {
    if (url === scheduleUrl) return Response.json([{ ...score, Status: 'InProgress' }]);
    expect(url).toBe(boxUrl);
    return Response.json({
      Score: { ...score, Status: frame.status, Quarter: '3', TimeRemaining: frame.clock, LastUpdated: frame.observed },
      PlayerGames: [{ Name: selection.player, PlayerID: 1002, Team: 'DAL', GameKey: game.gameKey,
        GlobalGameID: game.id, ReceivingYards: frame.yards, Updated: frame.observed }],
    });
  });
  vi.stubGlobal('fetch', fetchFixture);
  const schedule = () => GET(new Request(endpoint + '?date=' + date));
  const progress = () => POST(new Request(endpoint, {
    method: 'POST', body: JSON.stringify({ game, selection }),
  }));
  const at = (time: string) => vi.setSystemTime(new Date(time));

  at('2026-12-07T17:00:00Z');
  expect((await schedule()).status).toBe(400);
  expect((await progress()).status).toBe(400);
  expect(fetchFixture).not.toHaveBeenCalled();

  at('2025-09-04T22:40:15-04:00');
  expect(await (await schedule()).json()).toEqual({ games: [game] });
  const before = await (await progress()).json();
  expect(before).toMatchObject({ state: 'active', yards: 100, verification: 'provider_reported',
    clock: { quarter: 3, timeRemainingSec: 106 } });

  frame = { ...frame, yards: 97, clock: '0:27', observed: '2025-09-04T22:41:20-04:00' };
  at('2025-09-04T22:41:25-04:00');
  const after = await (await progress()).json();
  expect(after).toMatchObject({ state: 'active', yards: 97, verification: 'provider_reported',
    clock: { quarter: 3, timeRemainingSec: 27 } });

  at('2025-09-04T22:42:51-04:00');
  expect(await (await progress()).json()).toEqual({ state: 'unknown', reason: 'stale' });

  frame = { ...frame, yards: 110, status: 'Final', observed: '2025-09-04T23:55:00-04:00' };
  at('2025-09-04T23:56:00-04:00');
  const final = await (await progress()).json();
  expect(final).toMatchObject({ state: 'final_awaiting_grade', yards: 110, verification: 'provider_reported' });
  expect(final).not.toHaveProperty('clock');
  for (const result of [before, after, final]) {
    expect(result).not.toHaveProperty('needed');
    expect(result).not.toHaveProperty('grade');
  }
  expect(fetchFixture.mock.calls.map(([url]) => url)).toEqual([scheduleUrl, boxUrl, boxUrl, boxUrl, boxUrl]);
});

// Official completed-play values only; the game IDs and observation times are synthetic.
// https://static.www.nfl.com/image/upload/v1796730531/gamecenter/ac207eae-4feb-11f1-abca-2c54536568a9.pdf
it('replays a nullified Seattle catch without moving progress or grading a synthetic 30+ ladder', async () => {
  vi.useFakeTimers();
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('PULSE_NFL_PILOT_LIVE', '1');
  vi.stubEnv('SPORTSDATA_API_KEY', 'fixture-only');

  const date = '2026-12-07';
  const game = { id: 4001, scoreId: 4017, gameKey: 'qa-dallas-seattle', date, away: 'DAL', home: 'SEA' };
  const score = { GlobalGameID: game.id, ScoreID: game.scoreId, GameKey: game.gameKey,
    Day: date, AwayTeam: game.away, HomeTeam: game.home };
  const selection = { player: 'Jaxon Smith-Njigba', line: 30, ladder: true };
  const frames = [
    { label: 'eight-yard catch', yards: 8, quarter: '1', clock: '12:46', seconds: 766, time: '20:20', final: false },
    { label: 'five-yard catch nullified by defensive holding', yards: 8, quarter: '1', clock: '2:59', seconds: 179, time: '20:40', final: false },
    { label: '24-yard catch crosses the ladder', yards: 32, quarter: '3', clock: '13:32', seconds: 812, time: '22:00', final: false },
    { label: 'final without a sportsbook grade', yards: 32, quarter: '4', clock: '0:00', seconds: 0, time: '23:15', final: true },
  ];
  const scheduleUrl = 'https://api.sportsdata.io/v3/nfl/scores/json/ScoresByDate/2026-DEC-07';
  const boxUrl = 'https://api.sportsdata.io/v3/nfl/stats/json/BoxScoreByScoreIDV3/4017';
  let frame = frames[0]!;
  const fetchFixture = vi.fn(async (url: string) => {
    if (url === scheduleUrl) return Response.json([{ ...score, Status: 'InProgress' }]);
    expect(url).toBe(boxUrl);
    const observed = date + 'T' + frame.time + ':00-05:00';
    return Response.json({
      Score: { ...score, Status: frame.final ? 'Final' : 'InProgress',
        Quarter: frame.quarter, TimeRemaining: frame.clock, LastUpdated: observed },
      PlayerGames: [{ Name: selection.player, PlayerID: 2002, Team: 'SEA', GameKey: game.gameKey,
        GlobalGameID: game.id, ReceivingYards: frame.yards, Updated: observed }],
    });
  });
  vi.stubGlobal('fetch', fetchFixture);
  const headers = { 'x-real-ip': '192.0.2.17' };
  vi.setSystemTime(new Date(date + 'T20:20:05-05:00'));
  expect(await (await GET(new Request(endpoint + '?date=' + date, { headers }))).json()).toEqual({ games: [game] });

  for (const next of frames) {
    frame = next;
    vi.setSystemTime(new Date(date + 'T' + frame.time + ':05-05:00'));
    const res = await POST(new Request(endpoint, { method: 'POST', headers, body: JSON.stringify({ game, selection }) }));
    expect(res.status, frame.label).toBe(200);
    const result = await res.json();
    expect(result, frame.label).toMatchObject({
      state: frame.final ? 'final_awaiting_grade' : 'active',
      yards: frame.yards, verification: 'provider_reported',
      ...(!frame.final && { clock: { quarter: Number(frame.quarter), timeRemainingSec: frame.seconds } }),
    });
    if (frame.final) expect(result).not.toHaveProperty('clock');
    expect(result).not.toHaveProperty('needed');
    expect(result).not.toHaveProperty('grade');
  }
  expect(fetchFixture.mock.calls.map(([url]) => url)).toEqual([scheduleUrl, ...frames.map(() => boxUrl)]);
});
