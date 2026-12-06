import { NextResponse } from 'next/server';

import { CANONICAL_KEYS } from '@/src/core/env/keys';
import { readString } from '@/src/core/env/read.server';
import { fetchSportsDataNflLiveProgress } from '@/src/core/live/sportsDataNflLive.server';
import { asMarketType } from '@/src/core/markets/marketType';
import { liveTicketRequest, type LiveLookupTicket } from '@/src/core/track/liveTicketRequest';

function hashToUnit(input: string) {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

function buildDeterministicDemoUpdates(tickets: LiveLookupTicket[]) {
  const updates: Record<string, { currentValue: number; liveMargin: number; elapsedGameMinutes: number; quarter: 1 | 2 | 3 | 4 }> = {};

  for (const ticket of tickets) {
    for (const leg of ticket.legs) {
      const seed = hashToUnit(`${ticket.ticketId}:${leg.legId}:${Math.floor(Date.now() / 15000)}`);
      const elapsedGameMinutes = Number((8 + (seed * 28)).toFixed(1));
      const quarter = Math.min(4, Math.max(1, Math.floor(elapsedGameMinutes / 12) + 1)) as 1 | 2 | 3 | 4;
      const pace = asMarketType(leg.marketType, 'points') === 'assists' ? 0.66 : 0.9;
      updates[leg.legId] = {
        currentValue: Number((leg.threshold * (0.16 + (seed * pace))).toFixed(1)),
        liveMargin: Math.round(4 + (seed * 20)),
        elapsedGameMinutes,
        quarter,
      };
    }
  }

  return updates;
}

function buildDemoCoverage(tickets: LiveLookupTicket[]) {
  const coverage: Record<string, { coverage: 'full' | 'partial' | 'none'; legs: Record<string, { coverage: 'covered' | 'missing'; reason?: 'no_game_id' | 'provider_unavailable' | 'unsupported_market' }> }> = {};

  for (const ticket of tickets) {
    const legs: Record<string, { coverage: 'covered' | 'missing'; reason?: 'no_game_id' | 'provider_unavailable' | 'unsupported_market' }> = {};
    for (const leg of ticket.legs) {
      if (!leg.gameId && !leg.teams) {
        legs[leg.legId] = { coverage: 'missing', reason: 'no_game_id' };
        continue;
      }
      if (leg.marketType === 'moneyline') {
        legs[leg.legId] = { coverage: 'missing', reason: 'unsupported_market' };
        continue;
      }
      legs[leg.legId] = { coverage: 'covered' };
    }
    const covered = Object.values(legs).filter((item) => item.coverage === 'covered').length;
    const total = Object.keys(legs).length;
    coverage[ticket.ticketId] = {
      coverage: covered === 0 ? 'none' : covered === total ? 'full' : 'partial',
      legs,
    };
  }

  return coverage;
}

export async function POST(request: Request) {
  const parsed = liveTicketRequest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: { code: 'invalid_payload', message: 'Invalid tickets payload.' } },
      { status: 400 },
    );
  }

  const requestedMode = parsed.data.mode;
  const ticketRequestsLive = parsed.data.tickets.some((ticket) => ticket.mode === 'live');
  const liveRequested =
    requestedMode === 'live' ||
    ticketRequestsLive ||
    (!requestedMode && readString(CANONICAL_KEYS.LIVE_MODE) === '1');
  const tickets = parsed.data.tickets;

  if (liveRequested) {
    const live = await fetchSportsDataNflLiveProgress(tickets);
    if (!live.available) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: 'live_ticket_provider_unavailable',
            message: 'Provider-backed NFL player progress is unavailable for this tracked structure.',
          },
          data: {
            updates: {},
            coverage: live.coverage,
          },
          provenance: {
            mode: 'live',
            source: 'sportsdataio',
            reason: live.warnings[0] ?? 'provider_backed_live_updates_unavailable',
            warnings: live.warnings,
            generatedAt: live.generatedAt,
          },
        },
        { status: 503 },
      );
    }

    return NextResponse.json({
      ok: true,
      data: {
        updates: live.updates,
        coverage: live.coverage,
      },
      provenance: {
        mode: 'live',
        source: 'sportsdataio',
        reason: 'provider_backed_nfl_box_score',
        warnings: live.warnings,
        generatedAt: live.generatedAt,
      },
    });
  }

  if (requestedMode !== 'demo') {
    return NextResponse.json({
      ok: false,
      error: { code: 'live_ticket_provider_unavailable', message: 'Verified ticket progress is unavailable.' },
      data: { updates: {}, coverage: {} },
      provenance: { mode: 'live', reason: 'provider_unavailable' },
    }, { status: 503 });
  }

  return NextResponse.json({
    ok: true,
    data: {
      updates: buildDeterministicDemoUpdates(tickets),
      coverage: buildDemoCoverage(tickets),
    },
    provenance: {
      mode: 'demo',
      reason: 'Demo mode (deterministic live simulation)',
      generatedAt: new Date().toISOString(),
    },
  });
}
