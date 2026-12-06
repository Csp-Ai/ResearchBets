import type { TrackedTicket } from '@/src/core/track/types';

export type ProviderLegEvidence = {
  /** These bindings are supplied only by a trusted provider join, never OCR. */
  ticketId: string;
  legId: string;
  selection: string;
  eventId: string;
  eventBinding: 'verified';
  source: string;
  observedAt: string;
  state: 'not_started' | 'active' | 'final_awaiting_grade' | 'won' | 'lost' | 'void';
  gradeVerified: boolean;
  /** Server-verified settlement provenance. A score feed or input slip cannot supply this. */
  settlement?: {
    authorityId: string;
    recordId: string;
    supersedesRecordId?: string;
  };
};

const states = new Set(['not_started', 'active', 'final_awaiting_grade', 'won', 'lost', 'void']);
const gradeStates = new Set(['won', 'lost', 'void']);
const freshnessMs = 90_000;
const maxSettlementRecords = 16;
const validId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= 128 && id.trim() === id;

function verifiedSettlement(item: ProviderLegEvidence) {
  const settlement = item.settlement;
  if (!gradeStates.has(item.state) || item.gradeVerified !== true || !settlement ||
      !validId(settlement.authorityId) || !validId(settlement.recordId) ||
      (settlement.supersedesRecordId !== undefined && !validId(settlement.supersedesRecordId))) {
    return undefined;
  }
  return settlement;
}

/** Only an explicit, unbranched revision chain from one settlement authority may replace a grade. */
function resolveSettlement(records: readonly ProviderLegEvidence[]) {
  if (records.length > maxSettlementRecords) return undefined;
  const history = records.map(item => ({ item, grade: verifiedSettlement(item) }));
  const roots = history.filter(x => x.grade && x.grade.supersedesRecordId === undefined);
  const root = roots[0];
  if (roots.length !== 1 || !root?.grade) return undefined;
  const authorityId = root.grade.authorityId;
  const ids = new Set<string>();
  const next = new Map<string, typeof root>();
  for (const record of history) {
    const grade = record.grade;
    if (!grade || grade.authorityId !== authorityId || ids.has(grade.recordId)) return undefined;
    ids.add(grade.recordId);
    if (grade.supersedesRecordId !== undefined) {
      if (next.has(grade.supersedesRecordId)) return undefined;
      next.set(grade.supersedesRecordId, record);
    }
  }
  let current = root;
  const visited = new Set([root.grade.recordId]);
  while (current.grade) {
    const child = next.get(current.grade.recordId);
    if (!child?.grade) break;
    if (visited.has(child.grade.recordId) ||
        Date.parse(child.item.observedAt) <= Date.parse(current.item.observedAt)) return undefined;
    visited.add(child.grade.recordId);
    current = child;
  }
  return visited.size === history.length ? current.item : undefined;
}

export const isReviewedImport = (ticket: TrackedTicket) => (
  ticket.sourceHint === 'screenshot' || ticket.sourceHint === 'paste'
) && ticket.provenance?.review_state === 'reviewed';

export function selectionFingerprint(leg: TrackedTicket['legs'][number]) {
  return JSON.stringify([
    leg.league, leg.player, leg.marketType, leg.marketLabel ?? null,
    leg.threshold, leg.direction, leg.ladder === true, leg.contractSide ?? null,
  ]);
}

export type FollowLeg = {
  leg: TrackedTicket['legs'][number];
  state: ProviderLegEvidence['state'] | 'unknown';
  source?: string;
  observedAt?: string;
  reason?: 'missing' | 'stale' | 'unverified' | 'conflict';
};

export function describeReviewedFollow(
  ticket: TrackedTicket,
  evidence: readonly ProviderLegEvidence[] = [],
  now = Date.now(),
): { legs: FollowLeg[]; headline: string } {
  const legs = ticket.legs.map((leg): FollowLeg => {
    const matching = evidence.filter(item => item.ticketId === ticket.ticketId && item.legId === leg.legId);
    if (!matching.length) return { leg, state: 'unknown', reason: 'missing' };
    if (!Number.isFinite(now) || matching.some(item => {
      const observed = Date.parse(item.observedAt);
      return !states.has(item.state) || item.eventBinding !== 'verified' ||
        !leg.gameId || item.eventId !== leg.gameId || item.selection !== selectionFingerprint(leg) ||
        typeof item.source !== 'string' || !item.source.trim() || !Number.isFinite(observed) || observed > now;
    })) return { leg, state: 'unknown', reason: 'unverified' };

    const settlement = resolveSettlement(matching);
    if (settlement) {
      return { leg, state: settlement.state, source: settlement.source, observedAt: settlement.observedAt };
    }

    const item = matching[0];
    if (matching.length !== 1 || !item || item.settlement !== undefined) {
      return { leg, state: 'unknown', reason: 'conflict' };
    }

    // Check freshness before interpreting an uncertified grade as final-but-ungraded.
    const { source, observedAt } = item;
    if (now - Date.parse(observedAt) > freshnessMs) {
      return { leg, state: 'unknown', source, observedAt, reason: 'stale' };
    }
    return { leg, state: gradeStates.has(item.state) ? 'final_awaiting_grade' : item.state, source, observedAt };
  });
  const headline = legs.some(item => item.state === 'lost') ? 'Cooked · a leg was verified lost'
    : !legs.length || legs.some(item => item.state === 'unknown') ? 'Ticket status unknown'
    : legs.every(item => item.state === 'void') ? 'All selections verified void'
    : legs.every(item => item.state === 'won' || item.state === 'void') ? 'All remaining selections verified won'
    : legs.some(item => item.state === 'active') ? 'Still live · no verified losing leg'
    : legs.some(item => item.state === 'final_awaiting_grade') ? 'Waiting for verified grading'
    : 'Not started · no verified losing leg';
  return { legs, headline };
}
