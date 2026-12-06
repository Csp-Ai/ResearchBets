import { z } from 'zod';
import type { DraftSlipIngestion } from '@/src/core/slips/draftSlipStore';
import { screenshotMarks, summarizeImportedAutopsy, type ScreenshotMark } from './importedAutopsy';

export const LOCAL_AUTOPSY_KEY = 'rb:local-autopsy:v1';
const MAX_SAVED = 20;
const id = z.string().min(1).max(200);
const identitySchema = z.object({ slip_id: id, trace_id: id });
const selection = z.object({
  legId: id,
  player: z.string().trim().min(1).max(160),
  league: z.string().min(1).max(40),
  marketType: z.string().min(1).max(90),
  marketLabel: z.string().max(160).optional(),
  threshold: z.number(),
  direction: z.enum(['over', 'under']),
  ladder: z.boolean().optional(),
  unsupportedMarket: z.boolean().optional(),
  contractSide: z.enum(['yes', 'no']).optional(),
});
const entry = z.object({
  identity: identitySchema,
  authority: z.literal('user_reported'),
  source: z.enum(['screenshot', 'paste']),
  savedAt: z.iso.datetime(),
  incomplete: z.boolean(),
  rows: z.array(z.object({ leg: selection, mark: z.enum(screenshotMarks) })).min(1).max(40),
}).refine(item => new Set(item.rows.map(row => row.leg.legId)).size === item.rows.length);
export type LocalAutopsyIdentity = z.output<typeof identitySchema>;
export type LocalAutopsy = z.output<typeof entry>;

function sameIdentity(a: LocalAutopsyIdentity, b: LocalAutopsyIdentity) {
  return a.slip_id === b.slip_id && a.trace_id === b.trace_id;
}

export function listLocalAutopsies(): LocalAutopsy[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(LOCAL_AUTOPSY_KEY) ?? '[]');
    // One damaged item should not hide other local reviews.
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, MAX_SAVED).flatMap(item => {
      const validated = entry.safeParse(item);
      return validated.success ? [validated.data] : [];
    });
  } catch {
    return [];
  }
}

export function findLocalAutopsy(identity: LocalAutopsyIdentity) {
  return listLocalAutopsies().find(item => sameIdentity(item.identity, identity));
}

export function saveLocalAutopsy(identity: LocalAutopsyIdentity, ingestion: DraftSlipIngestion, marks: ReadonlyMap<string, ScreenshotMark>) {
  const report = summarizeImportedAutopsy(ingestion, marks);
  const saved = entry.parse({
    identity, authority: 'user_reported', source: ingestion.origin,
    savedAt: new Date().toISOString(), incomplete: report.incomplete,
    rows: report.rows.map(({ leg, mark }) => ({ leg: selection.parse(leg), mark })),
  });
  const all = listLocalAutopsies().filter(item => !sameIdentity(item.identity, identity));
  // Never write these marks to the verified outcomes/performance store.
  window.localStorage.setItem(LOCAL_AUTOPSY_KEY, JSON.stringify([saved, ...all].slice(0, MAX_SAVED)));
  return saved;
}

export function reopenLocalAutopsy(saved: LocalAutopsy): DraftSlipIngestion {
  return {
    origin: saved.source,
    userTicketStatus: 'unknown',
    rawExtractedText: '',
    parsedCandidate: [],
    confirmedAt: saved.savedAt,
    confirmedLegs: saved.rows.map(({ leg }) => leg),
    analysisMode: saved.incomplete ? 'incomplete' : 'research_only',
  };
}

/** Leg IDs alone are insufficient: a resumed import can keep its IDs while its terms change. */
export function matchingAutopsyMarks(ingestion: DraftSlipIngestion, saved?: LocalAutopsy) {
  if (!saved) return new Map<string, ScreenshotMark>();
  const current = summarizeImportedAutopsy(ingestion, new Map());
  if (current.incomplete !== saved.incomplete || current.rows.length !== saved.rows.length) return new Map<string, ScreenshotMark>();
  const terms = current.rows.map(row => selection.safeParse(row.leg));
  return terms.every((result, i) => result.success && JSON.stringify(result.data) === JSON.stringify(saved.rows[i]?.leg))
    ? new Map(saved.rows.map(row => [row.leg.legId, row.mark]))
    : new Map<string, ScreenshotMark>();
}
