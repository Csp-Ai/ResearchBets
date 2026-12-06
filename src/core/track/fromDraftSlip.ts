import type { SlipBuilderLeg } from '@/features/betslip/SlipBuilder';
import { buildLoopProvenance } from '@/src/core/bettor-loop/provenance';
import type { QuerySpine } from '@/src/core/nervous/spine';
import { SUPPORTED_MARKET_TYPES } from '@/src/core/markets/marketType';
import type { ConfirmedIngestionLeg, DraftSlipIngestion, DraftSlipState } from '@/src/core/slips/draftSlipStore';
import { screenshotCoverage } from '@/src/core/track/screenshotTicketMetadata';
import type { ParseConfidence, TrackedTicket, TrackedTicketLeg } from '@/src/core/track/types';

const NFL_MARKETS = new Set<SlipBuilderLeg['marketType']>([
  'passing_yards',
  'passing_tds',
  'rushing_yards',
  'rushing_receiving_yards',
  'receiving_yards',
  'receptions',
  'carries',
  'anytime_td',
]);

const parseThreshold = (line: string): number => {
  const match = line.match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : 0;
};

const parseDirection = (line: string): 'over' | 'under' =>
  /\bunder\b/i.test(line) ? 'under' : 'over';

const confidenceFor = (leg: SlipBuilderLeg): ParseConfidence => {
  if (leg.deadLegRisk === 'high') return 'low';
  if (typeof leg.confidence === 'number') {
    if (leg.confidence >= 0.7) return 'high';
    if (leg.confidence >= 0.5) return 'medium';
    return 'low';
  }
  return 'medium';
};

const sourceLooksParserDerived = (legs: SlipBuilderLeg[]) =>
  legs.some((leg) =>
    (leg.deadLegReasons ?? []).some((reason) => /parser|review before trust|ocr/i.test(reason)),
  );

const hash = (input: string) => {
  let value = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    value ^= input.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0).toString(16);
};

const fallbackTicketId = (legs: SlipBuilderLeg[]) =>
  `ticket_draft_${hash(
    legs
      .map((leg) => `${leg.id}|${leg.player}|${leg.marketType}|${leg.line}`)
      .sort()
      .join('||'),
  )}`;

const trackedLegId = (ticketId: string, originalId: string) =>
  `${encodeURIComponent(ticketId)}:${encodeURIComponent(originalId)}`;

const knownMarket = (value: string) => SUPPORTED_MARKET_TYPES.find(market => market === value);
const hasText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

const confirmationSignature = (ingestion: DraftSlipIngestion) => JSON.stringify([
  ingestion.origin, ingestion.confirmedAt, ingestion.analysisMode, ingestion.recognizedLegCount,
  ingestion.ticketMetadata, ingestion.unreadableScreenshots,
  Array.isArray(ingestion.confirmedLegs) && ingestion.confirmedLegs.map(leg => leg && [
    leg.legId, leg.sourceScreenshotIndex, leg.league, leg.player, leg.marketType, leg.marketLabel,
    leg.threshold, leg.direction, leg.odds, leg.teams, leg.contractSide, leg.quotedContractPercent,
    leg.ladder, leg.unsupportedMarket]),
]);

export function reviewedTrackingBlocker(
  draft: DraftSlipState,
  requested: {slip_id?: string | null; trace_id?: string | null} = {},
  displayed?: DraftSlipIngestion,
): string | null {
  const ingestion = draft.ingestion;
  if (!ingestion || !hasText(draft.slip_id) || !hasText(draft.trace_id) ||
      (requested.slip_id != null && requested.slip_id !== draft.slip_id) ||
      (requested.trace_id != null && requested.trace_id !== draft.trace_id) ||
      (displayed && confirmationSignature(displayed) !== confirmationSignature(ingestion))) {
    return 'This page does not match the reviewed ticket in this tab. Return to review before tracking.';
  }
  const confirmed = ingestion.confirmedLegs;
  if (!Array.isArray(confirmed) || !confirmed.length || ingestion.analysisMode === 'incomplete' ||
      !hasText(ingestion.confirmedAt) || !Number.isFinite(Date.parse(ingestion.confirmedAt)) ||
      (ingestion.unreadableScreenshots?.length ?? 0) > 0 ||
      (ingestion.recognizedLegCount != null && ingestion.recognizedLegCount !== confirmed.length) ||
      (ingestion.reviewedLegs && ingestion.reviewedLegs.length !== confirmed.length) ||
      (ingestion.ticketMetadata && screenshotCoverage(ingestion.ticketMetadata, confirmed.length).incomplete)) {
    return 'Confirm every selection on the complete ticket before tracking it in Pulse.';
  }
  if (confirmed.some(leg => !leg || typeof leg !== 'object')) {
    return 'Some exact terms could not be preserved. Return to review before tracking.';
  }
  const ids = new Set(confirmed.map(leg => leg.legId));
  if (ids.size !== confirmed.length || draft.legs.length !== confirmed.length ||
      new Set(draft.legs.map(leg => leg.id)).size !== confirmed.length ||
      draft.legs.some(leg => !ids.has(leg.id))) {
    return 'The selections in this tab no longer match the reviewed ticket. Return to review before tracking.';
  }
  if (confirmed.some(leg => !hasText(leg.legId) || !hasText(leg.player) ||
      !hasText(leg.league) || !knownMarket(leg.marketType) || !Number.isFinite(leg.threshold) ||
      (leg.direction !== 'over' && leg.direction !== 'under') ||
      (leg.contractSide != null && leg.contractSide !== 'yes' && leg.contractSide !== 'no') ||
      (leg.unsupportedMarket === true && !hasText(leg.marketLabel)))) {
    return 'Some exact terms could not be preserved. Return to review before tracking.';
  }
  return null;
}

const toReviewedTrackedLeg = (
  confirmed: ConfirmedIngestionLeg, ticketId: string, origin: DraftSlipIngestion['origin'],
): TrackedTicketLeg => ({
  legId: trackedLegId(ticketId, confirmed.legId),
  league: confirmed.league,
  teams: confirmed.teams,
  player: confirmed.player,
  marketType: knownMarket(confirmed.marketType)!,
  marketLabel: confirmed.marketLabel,
  threshold: confirmed.threshold,
  direction: confirmed.direction,
  directionObserved: confirmed.contractSide || confirmed.unsupportedMarket || confirmed.marketType === 'moneyline' ? false : undefined,
  odds: confirmed.odds,
  quotedContractPercent: confirmed.quotedContractPercent,
  contractSide: confirmed.contractSide,
  unsupportedMarket: confirmed.unsupportedMarket,
  source: origin === 'screenshot' ? 'screenshot_reviewed' : 'paste_reviewed',
  sourceScreenshotIndex: confirmed.sourceScreenshotIndex,
  parseConfidence: 'medium',
  ladder: confirmed.ladder,
});

const toTrackedLeg = (leg: SlipBuilderLeg, index: number, ticketId: string): TrackedTicketLeg => {
  const confidence = confidenceFor(leg);
  const nfl = NFL_MARKETS.has(leg.marketType);
  return {
    legId: trackedLegId(ticketId, leg.id || `draft-leg-${index + 1}`),
    league: nfl ? 'NFL' : 'NBA',
    gameId: leg.game,
    teams: leg.game,
    player: leg.player,
    rawPlayer: leg.player,
    marketType: leg.marketType,
    marketLabel: leg.marketType.replace(/_/g, ' '),
    threshold: leg.marketType === 'anytime_td' ? 1 : parseThreshold(leg.line),
    direction: parseDirection(leg.line),
    odds: leg.odds,
    source: sourceLooksParserDerived([leg]) ? 'xray_parser' : 'xray_draft',
    parseConfidence: confidence,
    needsReview: confidence === 'low',
    rawText: `${leg.player} ${leg.line}${leg.odds ? ` ${leg.odds}` : ''}`,
    ladder: /\+/.test(leg.line),
  };
};

export function draftSlipToTrackedTicket(input: {
  draft: DraftSlipState;
  spine: QuerySpine;
  now?: string;
}): TrackedTicket {
  const { draft, spine } = input;
  const ingestion = draft.ingestion;
  const createdAt = input.now ?? new Date().toISOString();
  const parserDerived = Boolean(draft.ingestion) || sourceLooksParserDerived(draft.legs);
  const hasReviewFlags = draft.legs.some((leg) => leg.deadLegRisk === 'high');
  const ticketId = draft.slip_id
    ? `ticket_${draft.slip_id}`
    : draft.trace_id
      ? `ticket_${draft.trace_id}`
      : fallbackTicketId(draft.legs);

  if (draft.ingestion) {
    const blocked = reviewedTrackingBlocker(draft);
    if (blocked) throw new Error(blocked);
  }
  return {
    ticketId,
    createdAt,
    sourceHint: draft.ingestion?.origin ?? (parserDerived ? 'screenshot' : 'xray'),
    rawSlipText: draft.ingestion ? '' : draft.legs
      .map((leg) => `${leg.player} ${leg.line}${leg.odds ? ` (${leg.odds})` : ''}`)
      .join('\n'),
    legs: ingestion
      ? ingestion.confirmedLegs.map(leg => toReviewedTrackedLeg(leg, ticketId, ingestion.origin))
      : draft.legs.map((leg, index) => toTrackedLeg(leg, index, ticketId)),
    trace_id: draft.trace_id ?? spine.trace_id,
    slip_id: draft.slip_id ?? spine.slip_id,
    sport: spine.sport,
    tz: spine.tz,
    date: spine.date,
    mode: spine.mode,
    provenance: buildLoopProvenance({
      mode: spine.mode,
      sourceType: parserDerived ? 'parser_derived' : 'board_staged',
      reviewState: draft.ingestion ? 'reviewed' : hasReviewFlags ? 'unreviewed' : 'reviewed',
    }),
  };
}
