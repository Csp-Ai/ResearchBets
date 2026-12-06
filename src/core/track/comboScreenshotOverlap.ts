import { inspectScreenshotTicket } from '@/src/core/track/screenshotTicketMetadata';
import type { TrackedTicketLeg } from '@/src/core/track/types';

type ScreenshotPart = { text: string; imageIndex: number };
type Reconciliation = { legs: TrackedTicketLeg[]; overlapCount: number; needsSeparation: boolean };

function normalized(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function keyForLeg(leg: TrackedTicketLeg): string | undefined {
  if (!leg.player.trim() || leg.player === 'Needs review' || !leg.contractSide ||
      leg.thresholdObserved !== true || !Number.isFinite(leg.threshold)) return undefined;
  return JSON.stringify([
    normalized(leg.player), leg.contractSide, leg.marketType, normalized(leg.marketLabel ?? ''),
    leg.threshold, leg.direction, leg.directionObserved, Boolean(leg.ladder), Boolean(leg.unsupportedMarket),
  ]);
}

function visibleMatchup(leg: TrackedTicketLeg): { key: string; tiedToSelection: boolean; codePair: boolean } | undefined {
  if (!leg.teams || leg.teams.length > 100) return undefined;
  // A game clock, score, or relative date can change between screenshots.
  // Strip only explicit status suffixes; the source text remains unchanged.
  const raw = leg.teams
    .replace(/^(?:(?:\[\s*\]|\d{1,2}\]|[@©®&•])\s*)+/, '')
    .replace(/\s+(?:[|·•]\s*|(?:today|tomorrow|yesterday|live|final)\b|q[1-4](?=\b|\d{1,2}\x3a\d{2}\b)|\d{1,2}\x3a\d{2}\b|\d{1,3}\s*[\x2d\x3a\u2013]\s*\d{1,3}\b).*$/i, '');
  const pair = raw.match(/^(.+?)\s+(?:at|vs\.?|versus|@)\s+(.+)$/i);
  if (!pair?.[1] || !pair[2]) return undefined;
  const left = pair[1].trim(), right = pair[2].trim();
  if (![left, right].every(team => /^[A-Za-z][A-Za-z0-9'. &-]{1,49}$/.test(team))) return undefined;
  const names = [normalized(left), normalized(right)];
  const selection = normalized(leg.player);
  return {
    key: names.join(' vs '),
    tiedToSelection: names.some(name => name === selection || name.startsWith(selection + ' ') || name.endsWith(' ' + selection)),
    codePair: [left, right].every(team => /^[A-Z]{2,4}$/.test(team))
  };
}

function sameContext(a: TrackedTicketLeg, b: TrackedTicketLeg): boolean {
  const bothLeagues = a.league !== 'Unknown' && b.league !== 'Unknown';
  if (bothLeagues && a.league !== b.league) return false;
  const left = visibleMatchup(a), right = visibleMatchup(b);
  if (!left || !right || left.key === right.key) return true;
  // Only contradict a join when both observed lines can credibly describe
  // this selection. Cropped or sticky OCR context is not verification.
  return !(left.tiedToSelection && right.tiedToSelection || left.codePair && right.codePair);
}

function bestContext(a: TrackedTicketLeg, b: TrackedTicketLeg): Pick<TrackedTicketLeg, 'teams' | 'gameId'> {
  const left = visibleMatchup(a), right = visibleMatchup(b);
  // Do not attach a sticky prior-event header over a leg's own named matchup.
  // When different headers cannot be assigned, keep the matchup unknown.
  const chosen = left && right && left.key !== right.key
    ? left.tiedToSelection ? a : right.tiedToSelection ? b : undefined
    : left ? a : right ? b : undefined;
  return { teams: chosen?.teams, gameId: chosen?.gameId };
}

/**
 * Reconcile a demonstrable scroll overlap, never a generic duplicate. The
 * exact declared count, adjacent matching suffix/prefix, and absence of
 * contradictory visible context are required together. The result is a candidate, not proof
 * that the ticket, event, or price was verified by a provider.
 */
export function reconcileComboScreenshotOverlap(
  legs: TrackedTicketLeg[], parts: ScreenshotPart[]
): Reconciliation {
  const unchanged = { legs, overlapCount: 0, needsSeparation: false };
  if (parts.length < 2) return unchanged;
  const metadata = parts.map(part => inspectScreenshotTicket(part.text));
  const declaredCombos = metadata.filter(meta => meta.format === 'kalshi_combo' && meta.declaredLegCount != null);
  if (declaredCombos.length < 2) return unchanged;

  // Two independently declared combos are unresolved until overlap is proven.
  const unresolved = { ...unchanged, needsSeparation: true };
  if (parts.length !== 2 || declaredCombos.length !== 2 || parts[1]!.imageIndex !== parts[0]!.imageIndex + 1)
    return unresolved;
  const [leftMeta, rightMeta] = declaredCombos;
  if (!leftMeta || !rightMeta || leftMeta.declaredCountConflict || rightMeta.declaredCountConflict ||
      leftMeta.declaredLegCount !== rightMeta.declaredLegCount ||
      leftMeta.screenshotState === 'closed_position' || rightMeta.screenshotState === 'closed_position')
    return unresolved;
  for (const field of ['cost', 'statedMaxPayout', 'statedMultiplier', 'displayedPotentialReturn'] as const) {
    if (leftMeta[field] != null && rightMeta[field] != null && leftMeta[field] !== rightMeta[field])
      return unresolved;
  }

  const first = legs.filter(leg => leg.sourceScreenshotIndex === parts[0]!.imageIndex);
  const second = legs.filter(leg => leg.sourceScreenshotIndex === parts[1]!.imageIndex);
  const count = leftMeta.declaredLegCount!;
  const overlapCount = first.length + second.length - count;
  if (first.length + second.length !== legs.length || overlapCount < 2 ||
      overlapCount >= first.length || overlapCount >= second.length) return unresolved;

  const firstKeys = first.map(keyForLeg), secondKeys = second.map(keyForLeg);
  if (firstKeys.includes(undefined) || secondKeys.includes(undefined) ||
      new Set(firstKeys).size !== firstKeys.length || new Set(secondKeys).size !== secondKeys.length)
    return unresolved;
  const firstOverlap = first.slice(-overlapCount), secondOverlap = second.slice(0, overlapCount);
  const mergedOverlap: TrackedTicketLeg[] = [];
  for (let i = 0; i < overlapCount; ++i) {
    const a = firstOverlap[i]!, b = secondOverlap[i]!;
    if (keyForLeg(a) !== keyForLeg(b) || !sameContext(a, b)) return unresolved;
    mergedOverlap.push({
      ...a,
      league: a.league === 'Unknown' ? b.league : a.league,
      ...bestContext(a, b),
      // Page captures may show different quotes for the exact same terms.
      quotedContractPercent: a.quotedContractPercent === b.quotedContractPercent
        ? a.quotedContractPercent : undefined,
      needsReview: true
    });
  }
  const merged = [...first.slice(0, -overlapCount), ...mergedOverlap, ...second.slice(overlapCount)];
  if (new Set(merged.map(keyForLeg)).size !== count) return unresolved;
  return { legs: merged, overlapCount, needsSeparation: false };
}
