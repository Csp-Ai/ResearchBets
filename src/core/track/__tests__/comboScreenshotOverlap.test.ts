import { describe, expect, it } from 'vitest';

import { reconcileComboScreenshotOverlap } from '@/src/core/track/comboScreenshotOverlap';
import { inspectScreenshotTicket, screenshotCoverage } from '@/src/core/track/screenshotTicketMetadata';
import { parseSlipTextToLegs } from '@/src/core/track/slipParser';

const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel',
  'India', 'Juliet', 'Kilo', 'Lima', 'Mike'];

function page(from: number, to: number, option: { quote?: number; differentEvent?: boolean; heading?: boolean } = {}) {
  return [
    ...(option.heading === false ? ['Kalshi'] : ['Combo • 13 Markets']), 'NBA',
    ...names.slice(from, to).flatMap((name, i) => [
      `${option.differentEvent && name === 'Foxtrot' ? 'Other' : 'Visiting'} ${name} vs Home ${name}`,
      `${['7]', '[]', '@', '®', '&'][i % 5]} Home ${name} to win ${name === 'Echo' ? '—' : name === 'Golf' ? (option.quote ?? 58) + '%' : '45%'}`
    ])
  ].join('\n');
}

function reconcile(first: string, second: string) {
  const parts = [{text:first, imageIndex:1}, {text:second, imageIndex:2}];
  return reconcileComboScreenshotOverlap(parts.flatMap(({text, imageIndex}) =>
    parseSlipTextToLegs(text, 'screenshot').map(leg => ({...leg, sourceScreenshotIndex:imageIndex}))
  ), parts);
}

describe('Kalshi screenshot page overlap', () => {
  it('recognizes exactly 13 unique candidates from two overlapping 7- and 8-leg pages', () => {
    const result = reconcile(
      page(0, 7).replace('Combo •', '(IP Combo'),
      page(5, 13, { quote: 59 }).replace('Combo •', '(IP Combo -')
    );
    expect(result.overlapCount).toBe(2);
    expect(result.needsSeparation).toBe(false);
    expect(result.legs.map(leg => leg.player)).toEqual(names.map(name => 'Home ' + name));
    expect(result.legs[4]?.quotedContractPercent).toBeUndefined();
    expect(result.legs[5]?.quotedContractPercent).toBe(45);
    expect(result.legs[6]?.quotedContractPercent).toBeUndefined();
    expect(result.legs[6]?.needsReview).toBe(true);
    expect(result.legs.every(leg => leg.odds === undefined)).toBe(true);
  });

  it('tolerates changing scoreboard text or a missing visible header for an exact scroll overlap', () => {
    const first = page(0, 7).replace('Visiting Foxtrot vs Home Foxtrot\n', '')
      .replace('Visiting Golf vs Home Golf', '[] Visiting Golf vs Home Golf Q106:35');
    const second = page(5, 13).replace('Visiting Golf vs Home Golf', '® Visiting Golf vs. Home Golf Q105:59');
    const result = reconcile(first, second);
    expect(result.overlapCount).toBe(2);
    expect(result.legs).toHaveLength(13);
    expect(result.legs[5]?.teams).toBe('Visiting Foxtrot vs Home Foxtrot');
  });

  it('retains independent tickets when apparently repeated names disagree on event context', () => {
    const result = reconcile(page(0, 7), page(5, 13, { differentEvent: true }));
    expect(result.overlapCount).toBe(0);
    expect(result.needsSeparation).toBe(true);
    expect(result.legs).toHaveLength(15);
  });

  it('leaves incomplete or unsupported overlaps in explicit review instead of manufacturing completeness', () => {
    const result = reconcile(page(0, 7), page(5, 12));
    expect(result.overlapCount).toBe(0);
    expect(result.needsSeparation).toBe(true);
    expect(result.legs).toHaveLength(14);
    expect(screenshotCoverage(inspectScreenshotTicket(page(0, 7)), 7)).toMatchObject({
      missingCount: 6, incomplete: true
    });
    const unlabeled = reconcile(page(0, 7), page(5, 13, {heading:false}));
    expect(unlabeled.overlapCount).toBe(0);
    expect(unlabeled.legs).toHaveLength(15);
  });
});
