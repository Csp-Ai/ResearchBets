import { describe, expect, it } from 'vitest';
import { scheduleEvidence, extractionEvidence, ticketContextEvidence } from '../benderEvidence';
const now = Date.parse('2026-12-03T20:00:00Z');
const retrievedAt = '2026-12-03T19:55:00Z';
describe('Bender cross-workspace evidence adapter', () => {
  it('distinguishes empty provider listings from unavailable schedules', () => {
    const input = { sport:'NFL', date:'2026-12-03', timeZone:'America/Phoenix' };
    expect(scheduleEvidence({...input, generatedAt:retrievedAt, mode:'cache', count:0},now)).toMatchObject({status:'observed',window:{sampleCount:0,completeness:'not_verified'}});
    expect(scheduleEvidence(input,now)).toMatchObject({status:'unavailable',window:{sampleCount:null}});
    expect(scheduleEvidence({...input,generatedAt:'2026-12-04T00:00:00Z',mode:'live',count:1},now).status).toBe('unavailable');
  });
  it('does not label parsed text as verified or reviewed', () => {
    expect(extractionEvidence({sourceHint:'screenshot',createdAt:retrievedAt,count:6})).toMatchObject({status:'unreviewed',reviewState:'unreviewed',inputType:'screenshot_text',window:{sampleCount:6},limitations:{verifiedOutcomes:false}});
  });
  it('retains absent legs and reports missing context without fabricated values', () => {
    const r=ticketContextEvidence({legs:[{id:'a',league:'NFL',market:'passing_yards',player:'Example'},{id:'b',league:'NCAAB',market:'points',player:'Other'}]}, {byLegId:{}},now);
    expect(r.status).toBe('unavailable');expect(r.legs).toHaveLength(2);
    expect(r.legs.flatMap(l=>l.observations).every(o=>o.status==='unavailable'&&o.retrievedAt===null)).toBe(true);
  });
  it('identifies stale injury reports and excludes future retrieval timestamps', () => {
    const r=ticketContextEvidence({legs:[{id:'a',league:'NBA',market:'points',player:'Example'}]}, {byLegId:{a:{injuries:{report:'Questionable',source:'SportsDataIO',retrievedAt,updatedAt:'2026-12-01T00:00:00Z',freshness:'stale'},history:{games:[{date:'2026-12-01',value:20}],source:'SportsDataIO',retrievedAt:'2026-12-04T00:00:00Z',freshness:'historical'}}}},now);
    expect(r.legs[0]?.observations[1]).toMatchObject({status:'observed',freshness:'stale'});
    expect(r.legs[0]?.observations[2]).toMatchObject({status:'unavailable',window:{sampleCount:null}});
    expect(r.legs[0]?.selectionReviewState).toBe('not_established_by_this_endpoint');
    expect(JSON.stringify(r)).not.toContain('Questionable');
  });
});
