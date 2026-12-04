import type { TicketEvidenceRequest, TicketEvidenceResponse } from '../run/ticketEvidence';

// Additive cross-workspace evidence envelope. No raw provider URLs, credentials,
// ticket text, probability estimates or new provider requests.
type Status = 'observed' | 'unreviewed' | 'unavailable';
const stamp = (value: string | undefined, now: number): string | null => {
  const t = Date.parse(value ?? '');
  return Number.isFinite(t) && t <= now ? new Date(t).toISOString() : null;
};
const base = (kind: string, scope: string, status: Status, source: string | null, retrievedAt: string | null) =>
  ({ schemaVersion: 1 as const, kind, scope, status, source, retrievedAt,
    limitations: { verifiedOutcomes: false, executableQuotes: false, calibratedProbability: false } });

export function scheduleEvidence(input: { sport: string; date: string; timeZone: string; generatedAt?: string; mode?: 'live' | 'cache'; count?: number; reason?: string }, now = Date.now()) {
  const retrievedAt = stamp(input.generatedAt, now);
  const observed = retrievedAt !== null && (input.mode === 'live' || input.mode === 'cache') &&
    Number.isSafeInteger(input.count) && (input.count ?? -1) >= 0;
  return {
    ...base('sports_schedule', 'provider_event_listing', observed ? 'observed' : 'unavailable',
      observed ? 'The Odds API' : null, observed ? retrievedAt : null),
    instrument: input.sport, window: { date: input.date, timeZone: input.timeZone, sampleCount: observed ? input.count : null, completeness: 'not_verified' },
    mode: observed ? input.mode : null, reason: observed ? null : input.reason ?? 'invalid_observation',
    note: 'Scheduled start is not verified game status, score, market price or outcome. Empty listings do not prove no games exist.'
  };
}
export function extractionEvidence(input: { sourceHint: string; createdAt: string; count: number }) {
  return {
    ...base('ticket_extraction', 'user_supplied_text', 'unreviewed', 'ResearchBets text parser', input.createdAt),
    inputType: input.sourceHint === 'screenshot' ? 'screenshot_text' : input.sourceHint === 'paste' ? 'pasted_text' : 'other_text',
    reviewState: 'unreviewed', window: { sampleCount: input.count, completeness: 'not_verified' },
    note: 'Parsing is not sportsbook verification. User review and independent market evidence are separate.'
  };
}
export function ticketContextEvidence(request: TicketEvidenceRequest, response: TicketEvidenceResponse, now = Date.now()) {
  const legs = request.legs.map(leg => {
    const context = response.byLegId[leg.id];
    const eventAt = stamp(context?.event?.retrievedAt, now);
    const injuryAt = stamp(context?.injuries?.retrievedAt, now);
    const updatedAt = stamp(context?.injuries?.updatedAt, now);
    const historyAt = stamp(context?.history?.retrievedAt, now);
    const event = Boolean(eventAt && context?.event?.source === 'The Odds API' && Number.isFinite(Date.parse(context.event.eventDate)));
    const injuries = Boolean(injuryAt && updatedAt && context?.injuries?.source === 'SportsDataIO');
    const history = Boolean(historyAt && context?.history?.source === 'SportsDataIO' && context.history.games.length);
    return { legId: leg.id, league: leg.league, market: leg.market,
      selectionReviewState: 'not_established_by_this_endpoint',
      observations: [
        { ...base('sports_event', 'candidate_schedule_match', event ? 'observed' : 'unavailable', event ? 'The Odds API' : null, event ? eventAt : null), observedAt: null, scheduledAt: event ? context?.event?.eventDate : null, note: 'Candidate event match, not verified ticket terms.' },
        { ...base('sports_injury', 'provider_report', injuries ? 'observed' : 'unavailable', injuries ? 'SportsDataIO' : null, injuries ? injuryAt : null), observedAt: injuries ? updatedAt : null, freshness: injuries ? now - Date.parse(updatedAt!) > 86400000 ? 'stale' : 'recent' : null },
        { ...base('sports_history', 'provider_stat_sample', history ? 'observed' : 'unavailable', history ? 'SportsDataIO' : null, history ? historyAt : null), window: { sampleCount: history ? context?.history?.games.length : null, completeness: 'not_verified' }, freshness: history ? context?.history?.freshness : null }
      ] };
  });
  return { schemaVersion: 1 as const, kind: 'ticket_context', scope: 'requested_selections', status: legs.some(l => l.observations.some(o => o.status === 'observed')) ? 'observed' : 'unavailable', source: null, retrievedAt: null,
    window: { sampleCount: legs.length, completeness: 'not_verified' }, legs,
    limitations: { verifiedOutcomes: false, executableQuotes: false, calibratedProbability: false },
    note: 'Unavailable context is not a negative injury report, zero historical performance or proof of a losing selection. This response does not establish user confirmation.' };
}
