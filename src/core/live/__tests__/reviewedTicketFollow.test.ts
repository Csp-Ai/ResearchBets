import { describe, expect, it } from 'vitest';
import { describeReviewedFollow, isReviewedImport, selectionFingerprint, type ProviderLegEvidence } from '../reviewedTicketFollow';
import type { TrackedTicket } from '@/src/core/track/types';

const now = Date.parse('2026-12-06T04:00:00.000Z');
const ticket: TrackedTicket = {
  ticketId: 'ticket-a', createdAt: new Date(now).toISOString(), sourceHint: 'screenshot', rawSlipText: '',
  provenance: { source_type: 'parser_derived', mode: 'live', review_state: 'reviewed' },
  legs: [
    { legId: 'a:1', gameId: 'event-1', league: 'NCAAF', player: 'Example State', marketType: 'moneyline', threshold: 0, direction: 'over', source: 'screenshot_reviewed', parseConfidence: 'high' },
    { legId: 'a:2', gameId: 'event-2', league: 'NFL', player: 'Example Player', marketType: 'anytime_td', threshold: 1, direction: 'over', ladder: true, source: 'screenshot_reviewed', parseConfidence: 'high' },
  ],
};
const evidence = (leg: TrackedTicket['legs'][number], patch: Partial<ProviderLegEvidence> = {}): ProviderLegEvidence => ({
  ticketId: ticket.ticketId, legId: leg.legId, eventId: leg.gameId!, selection: selectionFingerprint(leg),
  source: 'fixture source', observedAt: new Date(now-5000).toISOString(), eventBinding: 'verified',
  state: 'active', gradeVerified: false, ...patch
});
const [one,two]=ticket.legs as [TrackedTicket['legs'][number],TrackedTicket['legs'][number]];

describe('reviewed import follow safety', () => {
 it('keeps every imported leg visible and unknown without independent evidence', () => {
  expect(isReviewedImport(ticket)).toBe(true);
  const result=describeReviewedFollow(ticket, [], now);
  expect(result.headline).toBe('Ticket status unknown');
  expect(result.legs.map(x=>x.state)).toEqual(['unknown','unknown']);
 });
 it('requires exact ticket, event and market identity and fails closed on stale or conflicting evidence', () => {
  const a=evidence(one,{eventId:'wrong-event',state:'lost',gradeVerified:true});
  const b=evidence(two,{observedAt:new Date(now-91000).toISOString()});
  expect(describeReviewedFollow(ticket,[a,b],now).legs.map(x=>x.reason)).toEqual(['unverified','stale']);
  expect(describeReviewedFollow(ticket,[evidence(one),evidence(one)],now).legs[0]?.state).toBe('unknown');
  expect(describeReviewedFollow(ticket,[evidence(one,{ticketId:'ticket-b',state:'lost',gradeVerified:true})],now).headline).toBe('Ticket status unknown');
  expect(describeReviewedFollow(ticket,[evidence(one,{selection:'different contract',state:'lost',gradeVerified:true})],now).headline).toBe('Ticket status unknown');
 });
 it('distinguishes live progress, final-but-ungraded, and verified elimination', () => {
  expect(describeReviewedFollow(ticket,[evidence(one),evidence(two)],now).headline).toMatch(/^Still live/);
  expect(describeReviewedFollow(ticket,[evidence(one,{state:'lost'}),evidence(two,{state:'won',gradeVerified:true})],now).headline).toBe('Waiting for verified grading');
  expect(describeReviewedFollow(ticket,[evidence(one,{state:'lost',gradeVerified:true})],now).headline).toMatch(/^Cooked/);
  expect(describeReviewedFollow(ticket,[evidence(one,{state:'void',gradeVerified:true}),evidence(two,{state:'void',gradeVerified:true})],now).headline).toBe('All selections verified void');
 });
});
