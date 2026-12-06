import { describe, expect, it } from 'vitest';

import type { DraftSlipState } from '@/src/core/slips/draftSlipStore';
import { draftSlipToTrackedTicket } from '@/src/core/track/fromDraftSlip';

const baseDraft: DraftSlipState = {
  slip_id: 'slip-123',
  trace_id: 'trace-123',
  legs: [
    {
      id: 'leg-1',
      player: 'Justin Jefferson',
      marketType: 'receiving_yards',
      line: '60+ receiving yards',
      odds: '-300',
      game: 'GB @ MIN',
    },
    {
      id: 'leg-2',
      player: 'Jordan Mason',
      marketType: 'rushing_yards',
      line: '40+ rushing yards',
      odds: '-250',
      game: 'GB @ MIN',
    },
  ],
};

const spine = {
  sport: 'NFL',
  tz: 'America/Phoenix',
  date: '2026-09-13',
  mode: 'live' as const,
  trace_id: 'trace-spine',
};

describe('draftSlipToTrackedTicket', () => {
  it('keeps draft identity and normalizes NFL legs for live tracking', () => {
    const ticket = draftSlipToTrackedTicket({
      draft: baseDraft,
      spine,
      now: '2026-09-13T22:30:00.000Z',
    });

    expect(ticket.ticketId).toBe('ticket_slip-123');
    expect(ticket.trace_id).toBe('trace-123');
    expect(ticket.slip_id).toBe('slip-123');
    expect(ticket.mode).toBe('live');
    expect(ticket.legs).toHaveLength(2);
    expect(ticket.legs[0]).toMatchObject({
      league: 'NFL',
      marketType: 'receiving_yards',
      threshold: 60,
      direction: 'over',
      gameId: 'GB @ MIN',
    });
    expect(ticket.provenance).toMatchObject({
      source_type: 'board_staged',
      review_state: 'reviewed',
    });
  });

  it('preserves parser-derived trust state when a screenshot leg needs review', () => {
    const ticket = draftSlipToTrackedTicket({
      draft: {
        ...baseDraft,
        legs: [
          {
            ...baseDraft.legs[0]!,
            deadLegRisk: 'high',
            deadLegReasons: ['Parser marked this leg for review before trust.'],
          },
        ],
      },
      spine,
      now: '2026-09-13T22:30:00.000Z',
    });

    expect(ticket.sourceHint).toBe('screenshot');
    expect(ticket.provenance).toMatchObject({
      source_type: 'parser_derived',
      review_state: 'unreviewed',
    });
    expect(ticket.legs[0]).toMatchObject({
      source: 'xray_parser',
      parseConfidence: 'low',
      needsReview: true,
    });
  });

  it('normalizes anytime touchdown drafts to a threshold of one', () => {
    const ticket = draftSlipToTrackedTicket({
      draft: {
        legs: [
          {
            id: 'td',
            player: 'DeVon Achane',
            marketType: 'anytime_td',
            line: 'Anytime TD',
            odds: '+125',
            game: 'MIA @ LV',
          },
        ],
      },
      spine,
      now: '2026-09-13T22:30:00.000Z',
    });

    expect(ticket.legs[0]?.threshold).toBe(1);
    expect(ticket.ticketId).toMatch(/^ticket_draft_/);
  });
});

describe('reviewed ticket to Pulse', () => {
  const reviewed = {
    ...baseDraft,
    ingestion: {
      origin: 'screenshot' as const, userTicketStatus: 'proposed' as const, rawExtractedText: 'private text',
      confirmedAt: '2026-09-13T22:20:00.000Z', analysisMode: 'research_only' as const,
      recognizedLegCount: 2, parsedCandidate: [],
      confirmedLegs: [
        {legId:'leg-1', league:'NFL', player:'Justin Jefferson', marketType:'receiving_yards',
          marketLabel:'Receiving yards alternate', threshold:62, direction:'over' as const, ladder:true,
          odds:'+115', teams:'GB @ MIN', sourceScreenshotIndex:2},
        {legId:'leg-2', league:'Unknown', player:'Jordan Mason', marketType:'spread',
          marketLabel:'No on proposition: win by over 4 points', unsupportedMarket:true,
          contractSide:'no' as const, quotedContractPercent:57, threshold:4, direction:'over' as const},
      ],
    },
  };

  it('preserves exact confirmation rather than reparsing draft text and scopes IDs by ticket', () => {
    const ticket = draftSlipToTrackedTicket({draft:reviewed, spine});
    const second = draftSlipToTrackedTicket({draft:{...reviewed, slip_id:'slip-456'}, spine});
    expect(ticket.rawSlipText).toBe('');
    expect(ticket.legs).toMatchObject([
      {legId:'ticket_slip-123:leg-1', league:'NFL', threshold:62, ladder:true, odds:'+115',
        marketLabel:'Receiving yards alternate', teams:'GB @ MIN', sourceScreenshotIndex:2},
      {legId:'ticket_slip-123:leg-2', league:'Unknown', contractSide:'no', quotedContractPercent:57,
        threshold:4, unsupportedMarket:true, marketLabel:'No on proposition: win by over 4 points'},
    ]);
    expect(ticket.legs[0]?.gameId).toBeUndefined();
    expect(ticket.legs[1]?.odds).toBeUndefined();
    expect(second.legs[0]?.legId).toBe('ticket_slip-456:leg-1');
  });

  it('rejects partial, duplicate, and stale draft selection mappings', () => {
    const make = (patch: Partial<DraftSlipState>) => draftSlipToTrackedTicket({draft:{...reviewed, ...patch}, spine});
    expect(() => make({ingestion:{...reviewed.ingestion, analysisMode:'incomplete'}})).toThrow(/complete ticket/);
    expect(() => make({ingestion:{...reviewed.ingestion, recognizedLegCount:3}})).toThrow(/complete ticket/);
    expect(() => make({ingestion:{...reviewed.ingestion, unreadableScreenshots:[2]}})).toThrow(/complete ticket/);
    expect(() => make({legs:[...reviewed.legs.slice(0,1), {...reviewed.legs[1]!, id:'other'}]})).toThrow(/no longer match/);
    expect(() => make({legs:[reviewed.legs[0]!,reviewed.legs[0]!]})).toThrow(/no longer match/);
    expect(() => make({slip_id:undefined})).toThrow(/does not match/);
  });
});
