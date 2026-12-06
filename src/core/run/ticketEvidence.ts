import { z } from 'zod';

import { SUPPORTED_MARKET_TYPES } from '@/src/core/markets/marketType';

export const ticketEvidenceRequest = z.object({
  legs: z.array(z.object({
    id: z.string().min(1).max(100),
    player: z.string().trim().min(1).max(100),
    league: z.string().max(20),
    market: z.enum(SUPPORTED_MARKET_TYPES),
    matchup: z.string().trim().max(120).optional()
  })).min(1).max(30)
});

export type TicketEvidenceRequest = z.infer<typeof ticketEvidenceRequest>;

export type TicketEvidence = {
  event?: {
    matchup: string;
    eventDate: string;
    source: 'The Odds API';
    retrievedAt: string;
    freshness: 'current provider listing';
  };
  injuries?: {
    report: string;
    source: 'SportsDataIO';
    retrievedAt: string;
    updatedAt: string;
    freshness: 'recent' | 'stale';
  };
  history?: {
    games: Array<{ date: string; value: number }>;
    source: 'SportsDataIO';
    retrievedAt: string;
    freshness: 'historical' | 'cached historical';
  };
};

// Additive presentation only. Keep the underlying evidence envelope and
// provider timestamps separate from this compact deterministic summary.
export const reviewedEvidenceBrief = z.object({
  method: z.literal('deterministic-v1'),
  status: z.enum(['observed', 'unavailable']),
  checkedSelections: z.number().int().min(1).max(30),
  facts: z.array(z.object({
    text: z.string().max(300),
    source: z.enum(['The Odds API', 'SportsDataIO']),
    retrievedAt: z.string().datetime().nullable(),
  })).max(3),
  gaps: z.array(z.object({
    code: z.enum(['SPORTS_EVENT', 'SPORTS_INJURY', 'SPORTS_HISTORY', 'STALE_INJURY', 'TERMS', 'NO_VALID_EVIDENCE']),
    text: z.string().max(300),
  })).max(5),
}).strict().superRefine((brief, ctx) => {
  if ((brief.status === 'observed') !== (brief.facts.length > 0)) {
    ctx.addIssue({ code: 'custom', message: 'Status must match the source facts.' });
  }
  if (!brief.gaps.some(gap => gap.code === 'TERMS')) {
    ctx.addIssue({ code: 'custom', message: 'A ticket terms qualification is required.' });
  }
});

export type ReviewedEvidenceBrief = z.infer<typeof reviewedEvidenceBrief>;
export type TicketEvidenceResponse = {
  byLegId: Record<string, TicketEvidence>;
  sourceBrief?: ReviewedEvidenceBrief;
};
