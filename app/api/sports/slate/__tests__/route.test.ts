import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchEvents = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-21T20:00:00Z'));
  vi.resetModules();
  vi.clearAllMocks();
  vi.doMock('next/cache', () => ({ unstable_cache: (callback: unknown) => callback }));
  vi.doMock('@/src/core/env/read.server', () => ({ resolveWithAliases: () => 'test-key' }));
  vi.doMock('@/src/core/providers/registry.server', () => ({
    getProviderRegistry: () => ({
      oddsProvider: { id: 'the-odds-api', fetchEvents },
    }),
  }));
});

afterEach(() => vi.useRealTimers());

describe('provider-backed schedule-only sports API', () => {
  it('uses viewer-local dates and never invents missing games', async () => {
    const { verifiedScheduleEvents } = await import('@/src/core/sports/schedule');
    const events = [
      { id: 'g1', commence_time: '2026-11-22T03:00:00Z', home_team: 'B', away_team: 'A' },
      { id: 'g2', commence_time: '2026-11-22T13:00:00Z', home_team: 'D', away_team: 'C' },
      { id: 'g3', commence_time: '2026-11-22T03:00:00Z', home_team: '', away_team: 'A' },
    ];
    const games = verifiedScheduleEvents(events, 'NBA', 'America/Phoenix', '2026-11-21', Date.parse('2026-11-22T02:00:00Z'));
    expect(games.map((g) => g.id)).toEqual(['g1']);
    expect(games[0]?.startTimeISO).toBe('2026-11-22T03:00:00Z');
    expect(games[0]?.propsPreview).toEqual([]);
  });

  it('rejects unsupported sport before querying the provider', async () => {
    const { GET } = await import('../route');
    const response = await GET(new Request('http://localhost/api/sports/slate?sport=NCAAF'));
    expect(response.status).toBe(400);
    expect(fetchEvents).not.toHaveBeenCalled();
  });

  it('returns a verified schedule without requiring player props', async () => {
    fetchEvents.mockResolvedValueOnce({
      events: [{ id: 'event1', commence_time: '2026-11-22T03:00:00Z', home_team: 'Home', away_team: 'Away' }]
    });
    const { GET } = await import('../route');
    const response = await GET(new Request('http://localhost/api/sports/slate?sport=NBA&date=2026-11-21&tz=America/Phoenix'));
    const body = await response.json() as { ok: boolean; data: { games: unknown[]; board: unknown[]; mode: string } };
    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data.board).toEqual([]);
    expect(body.data.mode).toBe('live');
    expect(body).toMatchObject({ evidence: { kind: 'sports_schedule', status: 'observed', window: { sampleCount: 1, completeness: 'not_verified' } } });
  });

  it('coalesces concurrent discovery across viewer timezones', async () => {
    fetchEvents.mockResolvedValueOnce({ events: [] });
    const { GET } = await import('../route');
    const [phoenix, utc] = await Promise.all([
      GET(new Request('http://localhost/api/sports/slate?sport=NBA&tz=America/Phoenix')),
      GET(new Request('http://localhost/api/sports/slate?sport=NBA&tz=UTC')),
    ]);
    expect(phoenix.status).toBe(200);
    expect(utc.status).toBe(200);
    expect(fetchEvents).toHaveBeenCalledTimes(1);
  });

  it('honors provider cooldown across sports', async () => {
    fetchEvents.mockRejectedValueOnce(Object.assign(new Error('throttled'), {
      status: 429, retryAfterMs: 120_000,
    }));
    const { GET } = await import('../route');
    expect((await GET(new Request('http://localhost/api/sports/slate?sport=NBA'))).status).toBe(503);
    expect((await GET(new Request('http://localhost/api/sports/slate?sport=MLB'))).status).toBe(503);
    expect(fetchEvents).toHaveBeenCalledTimes(1);
  });

  it('never converts missing provider coverage into demo fixtures', async () => {
    fetchEvents.mockRejectedValueOnce(new Error('upstream failed'));
    const { GET } = await import('../route');
    const response = await GET(new Request('http://localhost/api/sports/slate?sport=NHL&date=2026-11-21&tz=America/Phoenix'));
    const body = await response.json() as { ok: boolean; reason?: string; data: unknown };
    expect(response.status).toBe(503);
    expect(body).toMatchObject({ ok: false, data: null, reason: 'schedule_provider_unavailable', evidence: { status: 'unavailable', window: { sampleCount: null } } });
  });
});
