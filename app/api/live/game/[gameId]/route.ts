import { randomUUID } from 'node:crypto';

import { NextResponse } from 'next/server';

import {
  errorEnvelope,
  resolveTraceId,
  successEnvelope
} from '../../../../../src/core/api/envelope';
import { normalizeSpine } from '../../../../../src/core/nervous/spine';
import { ensureTraceId } from '../../../../../src/core/trace/trace_id';
import { emitLivePageEvent, getCachedQuickModel } from '../../../../../src/core/live/liveModel';
import { getPlayerPropsMomentum } from '../../../../../src/core/live/playerProps';
import { evaluateHeuristicMicrostructure } from '../../../../../src/core/heuristics/microstructure';
import { resolveGameFromRegistry } from '../../../../../src/core/games/registry';
import { MarketSnapshotSchema } from '../../../../../src/core/contracts/terminalSchemas';
import { getMarketSnapshot } from '../../../../../src/core/markets/marketData';

export async function GET(request: Request, props0: { params: Promise<{ gameId: string }> }) {
  const params = await props0.params;
  const { searchParams } = new URL(request.url);
  const registryGame = resolveGameFromRegistry(params.gameId);
  const sport = searchParams.get('sport') ?? registryGame?.league ?? 'NFL';
  const requestedTraceId = resolveTraceId(request);
  const { trace_id: traceId } = ensureTraceId(normalizeSpine({ trace_id: requestedTraceId ?? undefined }));
  const runId = `live_game_${randomUUID()}`;

  const snapshotResult = MarketSnapshotSchema.safeParse(await getMarketSnapshot({ sport }));
  if (!snapshotResult.success) {
    const fallbackSnapshot = MarketSnapshotSchema.safeParse(await getMarketSnapshot({ sport: 'NFL' }));
    const fallbackGame = fallbackSnapshot.success
      ? fallbackSnapshot.data.games.find((item) => item.gameId === params.gameId) ?? null
      : null;
    return NextResponse.json({
      ok: false,
      error_code: 'schema_invalid',
      source: 'demo',
      degraded: true,
      game: fallbackGame,
      model: fallbackGame ? getCachedQuickModel(fallbackGame.gameId) : null,
      props: fallbackGame ? getPlayerPropsMomentum(fallbackGame.gameId, fallbackGame.sport) : []
    });
  }

  const snapshot = snapshotResult.data;
  const game = snapshot.games.find((item) => item.gameId === params.gameId);
  if (!game)
    return NextResponse.json(
      errorEnvelope({ traceId, errorCode: 'game_not_found', source: 'demo' }),
      { status: 404 }
    );

  await emitLivePageEvent({
    eventName: 'live_game_opened',
    traceId,
    runId,
    gameId: game.gameId,
    sport
  });

  return NextResponse.json(
    successEnvelope({
      traceId,
      data: {
        run_id: runId,
        snapshot_loaded_at: snapshot.loadedAt,
        game,
        model: getCachedQuickModel(game.gameId),
        props: getPlayerPropsMomentum(game.gameId, sport),
        heuristics: evaluateHeuristicMicrostructure({
          game,
          snapshotLoadedAt: snapshot.loadedAt
        })
      },
      degraded: game.degraded,
      source: game.source
    })
  );
}
