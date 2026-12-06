import type { ConfirmedIngestionLeg, DraftSlipIngestion } from '@/src/core/slips/draftSlipStore';

export const screenshotMarks = ['unknown', 'hit', 'miss', 'push', 'void', 'injury_covered'] as const;
export type ScreenshotMark = typeof screenshotMarks[number];

export function selectionLabel(leg: ConfirmedIngestionLeg): string {
  const market = leg.marketLabel || leg.marketType.replace(/_/g, ' ');
  if (leg.contractSide || leg.unsupportedMarket || leg.marketType === 'moneyline' || leg.marketType === 'anytime_td') return market;
  const terms = leg.ladder ? `${leg.threshold}+` : `${leg.direction === 'under' ? 'Under' : 'Over'} ${leg.threshold}`;
  return `${market} · ${terms}`;
}

export function summarizeImportedAutopsy(ingestion: DraftSlipIngestion, marks: ReadonlyMap<string, ScreenshotMark>) {
  const seen = new Set<string>();
  const rows = ingestion.confirmedLegs.flatMap(leg => {
    if (!leg.legId || seen.has(leg.legId)) return [];
    seen.add(leg.legId);
    return [{ leg, mark: marks.get(leg.legId) ?? 'unknown' }];
  });
  const counts: Record<ScreenshotMark, number> = { unknown: 0, hit: 0, miss: 0, push: 0, void: 0, injury_covered: 0 };
  const players = new Map<string, { label: string; count: number }>();
  for (const { leg, mark } of rows) {
    counts[mark]++;
    const key = `${leg.league}:${leg.player.trim().toLowerCase()}`;
    const item = players.get(key);
    players.set(key, { label: leg.player, count: (item?.count ?? 0) + 1 });
  }
  const incomplete = ingestion.analysisMode === 'incomplete' ||
    (ingestion.unreadableScreenshots?.length ?? 0) > 0 ||
    ingestion.ticketMetadata?.declaredCountConflict === true ||
    (ingestion.ticketMetadata?.declaredLegCount ?? rows.length) !== rows.length ||
    (ingestion.recognizedLegCount ?? rows.length) !== rows.length ||
    ingestion.confirmedLegs.length !== rows.length;
  return { rows, counts, incomplete, repeatedPlayers: [...players.values()].filter(p => p.count > 1) };
}
