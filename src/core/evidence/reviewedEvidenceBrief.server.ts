import engine from './generated/bender-evidence-reasoning.cjs';
import type { ticketContextEvidence } from './benderEvidence';
import { reviewedEvidenceBrief, type ReviewedEvidenceBrief } from '../run/ticketEvidence';

/** Project the existing same-origin evidence response; never call a provider here. */
export function buildReviewedEvidenceBrief(
  envelope: ReturnType<typeof ticketContextEvidence>,
  now: number,
): ReviewedEvidenceBrief | undefined {
  const result = engine.reason(envelope, now);
  const candidate = reviewedEvidenceBrief.safeParse({
    method: result.method,
    status: result.status === 'observed' ? 'observed' : 'unavailable',
    checkedSelections: envelope.legs.length,
    facts: result.facts,
    gaps: result.gaps,
  });
  return candidate.success ? candidate.data : undefined;
}
