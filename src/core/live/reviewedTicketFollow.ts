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
};

const states = new Set(['not_started', 'active', 'final_awaiting_grade', 'won', 'lost', 'void']);
const gradeStates = new Set(['won', 'lost', 'void']);
const freshnessMs = 90_000;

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
  reason?: 'missing' | 'stale' | 'unverified';
};

export function describeReviewedFollow(
  ticket: TrackedTicket,
  evidence: readonly ProviderLegEvidence[] = [],
  now = Date.now(),
): { legs: FollowLeg[]; headline: string } {
  const legs = ticket.legs.map((leg): FollowLeg => {
    const matching = evidence.filter(item => item.ticketId === ticket.ticketId && item.legId === leg.legId);
    const item = matching[0];
    if (!item) return { leg, state: 'unknown', reason: 'missing' };
    const observed = Date.parse(item.observedAt);
    if (matching.length !== 1 || !states.has(item.state) || item.eventBinding !== 'verified' ||
      !leg.gameId || item.eventId !== leg.gameId || item.selection !== selectionFingerprint(leg) ||
      typeof item.source !== 'string' || !item.source.trim() || !Number.isFinite(now) || !Number.isFinite(observed) || observed > now) {
      return { leg, state: 'unknown', reason: 'unverified' };
    }
    if (gradeStates.has(item.state) && item.gradeVerified !== true) {
      return { leg, state: 'final_awaiting_grade', source: item.source, observedAt: item.observedAt };
    }
    if (!gradeStates.has(item.state) && now - observed > freshnessMs) {
      return { leg, state: 'unknown', source: item.source, observedAt: item.observedAt, reason: 'stale' };
    }
    return { leg, state: item.state, source: item.source, observedAt: item.observedAt };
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
