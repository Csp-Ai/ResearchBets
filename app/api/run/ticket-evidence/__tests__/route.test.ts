import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../route';
import { fetchTicketEvidence } from '@/src/core/run/ticketEvidence.server';

vi.mock('@/src/core/http/rateLimit', () => ({ applyRateLimit: () => undefined }));
vi.mock('@/src/core/run/ticketEvidence.server', () => ({ fetchTicketEvidence: vi.fn() }));

const current = '2026-12-06T03:50:00.000Z';
const stale = '2026-12-04T00:00:00.000Z';
const request = () => new Request('http://localhost/api/run/ticket-evidence', {
  method: 'POST',
  body: JSON.stringify({ legs: [
    { id: 'a', league: 'NBA', market: 'points', player: 'TEST private name' },
    { id: 'b', league: 'NFL', market: 'passing_yards', player: 'OTHER private name' },
  ] }),
});

describe('ticket evidence endpoint', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(current)); vi.mocked(fetchTicketEvidence).mockReset(); });
  afterEach(() => vi.useRealTimers());

  it('adds deterministic source coverage without another query or leaking original inputs into the brief', async () => {
    vi.mocked(fetchTicketEvidence).mockResolvedValue({
      byLegId: {
        a: {
          event: { matchup: 'alpha vs beta', eventDate: current, source: 'The Odds API', retrievedAt: current, freshness: 'current provider listing' },
          injuries: { report: 'TEST free text', source: 'SportsDataIO', updatedAt: stale, retrievedAt: current, freshness: 'stale' },
          history: { games: [{ date: stale, value: 20 }], source: 'SportsDataIO', retrievedAt: current, freshness: 'historical' },
        },
      },
    });
    const res = await POST(request());
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(fetchTicketEvidence).toHaveBeenCalledTimes(1);
    expect(body.evidence).toMatchObject({ kind: 'ticket_context', schemaVersion: 1 });
    expect(body.byLegId.a.event.matchup).toBe('alpha vs beta');
    expect(body.sourceBrief).toMatchObject({ status: 'observed', checkedSelections: 2, method: 'deterministic-v1' });
    expect(body.sourceBrief.facts).toHaveLength(3);
    expect(body.sourceBrief.gaps.map((g: { code: string }) => g.code)).toEqual(
      ['SPORTS_EVENT', 'SPORTS_INJURY', 'SPORTS_HISTORY', 'STALE_INJURY', 'TERMS'],
    );
    expect(JSON.stringify(body.sourceBrief)).not.toMatch(/private name|free text|alpha vs beta|"probability"/);
  });

  it('keeps a provider outage distinct from no injuries or zero historical hits', async () => {
    vi.mocked(fetchTicketEvidence).mockResolvedValue({ byLegId: {} });
    const body = await (await POST(request())).json();
    expect(body.sourceBrief).toMatchObject({ status: 'unavailable', facts: [], checkedSelections: 2 });
    expect(body.sourceBrief.gaps).toHaveLength(4);
  });
});
