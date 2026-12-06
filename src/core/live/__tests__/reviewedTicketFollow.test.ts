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
function grade(
  leg: TrackedTicket['legs'][number], state: 'won' | 'lost' | 'void',
  recordId = 'grade-1', supersedesRecordId?: string, ageMs = 5_000, authorityId = 'official-grader',
) {
  return evidence(leg, {
    state, gradeVerified: true, observedAt: new Date(now - ageMs).toISOString(),
    settlement: { authorityId, recordId, supersedesRecordId },
  });
}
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
  expect(describeReviewedFollow(ticket,[evidence(one,{state:'lost'}),grade(two, 'won')],now).headline).toBe('Waiting for verified grading');
  expect(describeReviewedFollow(ticket,[grade(one, 'lost')],now).headline).toMatch(/^Cooked/);
  expect(describeReviewedFollow(ticket,[grade(one, 'void'),grade(two, 'void')],now).headline).toBe('All selections verified void');
 });
 it('ages out unverified grades and does not treat a boolean as settlement proof', () => {
  const stale = evidence(one, { state: 'lost', gradeVerified: true, observedAt: new Date(now - 90_001).toISOString() });
  expect(describeReviewedFollow(ticket, [stale, grade(two, 'won')], now).legs[0]).toMatchObject({ state: 'unknown', reason: 'stale' });
  expect(describeReviewedFollow(ticket, [evidence(one, { state: 'lost', gradeVerified: true }), grade(two, 'won')], now).headline).toBe('Waiting for verified grading');
  expect(describeReviewedFollow(ticket, [grade(one, 'lost', 'original', undefined, 300_000)], now).headline).toMatch(/^Cooked/);
 });
 it('accepts a later same-authority correction only through an explicit revision chain, regardless of record order', () => {
  const original = grade(one, 'lost', 'original', undefined, 300_000);
  const correction = grade(one, 'void', 'corrected', 'original', 15_000);
  const secondCorrection = grade(one, 'won', 'second', 'corrected', 2_000);
  expect(describeReviewedFollow(ticket, [original, grade(two, 'won')], now).headline).toMatch(/^Cooked/);
  expect(describeReviewedFollow(ticket, [correction, original, grade(two, 'won')], now).legs[0]?.state).toBe('void');
  expect(describeReviewedFollow(ticket, [secondCorrection, original, correction, grade(two, 'won')], now).headline).toBe('All remaining selections verified won');
 });
 it.each([
  ['undeclared replacement', grade(one, 'void', 'corrected', undefined, 1000)],
  ['wrong authority', grade(one, 'void', 'corrected', 'original', 1000, 'mirror-grader')],
  ['missing ancestor', grade(one, 'void', 'corrected', 'missing', 1000)],
  ['same timestamp', grade(one, 'void', 'corrected', 'original', 10_000)],
  ['backdated correction', grade(one, 'void', 'corrected', 'original', 20_000)],
  ['duplicate record identity', grade(one, 'void', 'original', 'original', 1000)],
  ['wrong event', { ...grade(one, 'void', 'corrected', 'original', 1000), eventId: 'other-event' }],
  ['wrong market', { ...grade(one, 'void', 'corrected', 'original', 1000), selection: 'other-selection' }],
 ])('fails closed for %s', (_, correction) => {
  const original = grade(one, 'lost', 'original', undefined, 10_000);
  const result = describeReviewedFollow(ticket, [original, correction, grade(two, 'won')], now);
  expect(result.headline).toBe('Ticket status unknown');
  expect(result.legs[0]?.state).toBe('unknown');
 });
 it('does not treat incomplete, forked, mirrored or oversized evidence as a correction', () => {
  const original = grade(one, 'lost', 'original', undefined, 20_000);
  const correction = grade(one, 'void', 'corrected', 'original', 5000);
  const cases = [
    [correction],
    [original, correction, grade(one, 'won', 'fork', 'original', 1000)],
    [original, { ...original, source: 'same underlying feed via a mirror' }],
    [original, ...Array.from({ length: 16 }, (_, index) =>
      grade(one, 'void', 'r' + index, index === 0 ? 'original' : 'r' + (index - 1), 16_000 - index * 1000))],
  ];
  for (const records of cases) {
    expect(describeReviewedFollow(ticket, records, now).legs[0]).toMatchObject({ state: 'unknown', reason: 'conflict' });
  }
 });
});
