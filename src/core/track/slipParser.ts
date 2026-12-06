import { asMarketType, type MarketType } from '@/src/core/markets/marketType';
import type { ParseConfidence, TrackedTicketLeg } from '@/src/core/track/types';
import { inspectScreenshotTicket } from '@/src/core/track/screenshotTicketMetadata';

const MARKET_TOKEN_MAP: Array<{ pattern: RegExp; marketType: MarketType; label: string }> = [
  { pattern: /\b(?:rushing|rush)\s*\+\s*(?:receiving|rec)\s+(?:yards?|yds?)\b/i, marketType: 'rushing_receiving_yards', label: 'Rushing + receiving yards' },
  { pattern: /\b(?:passing|pass)\s+(?:yards?|yds?)\b/i, marketType: 'passing_yards', label: 'Passing yards' },
  { pattern: /\b(?:passing|pass)\s+(?:touchdowns?|tds?)\b/i, marketType: 'passing_tds', label: 'Passing TDs' },
  { pattern: /\b(?:rushing|rush)\s+(?:yards?|yds?)\b/i, marketType: 'rushing_yards', label: 'Rushing yards' },
  { pattern: /\b(?:receiving|rec)\s+(?:yards?|yds?)\b/i, marketType: 'receiving_yards', label: 'Receiving yards' },
  { pattern: /\b(?:receptions?|catches)\b/i, marketType: 'receptions', label: 'Receptions' },
  { pattern: /\b(?:carries|rush(?:ing)?\s+attempts?)\b/i, marketType: 'carries', label: 'Carries' },
  { pattern: /\b(?:any\s*time|anytime)\s+(?:touchdown|td)(?:\s+scorer)?\b|\battd\b|\bto\s+score(?:\s+a)?\s+touchdown\b/i, marketType: 'anytime_td', label: 'Anytime TD' },
  { pattern: /\bmoneyline\b/i, marketType: 'moneyline', label: 'Moneyline' },
  { pattern: /\bpra\b|points\s*\+\s*rebounds\s*\+\s*assists|pts?\s*\+\s*reb\s*\+\s*ast/i, marketType: 'pra', label: 'PRA' },
  { pattern: /\b(?:rebs?|rebounds?)\s*\+\s*(?:asts?|assists?)\b/i, marketType: 'ra', label: 'Rebounds + assists' },
  { pattern: /\b3\s*(pt|pointer)|threes?\b/i, marketType: 'threes', label: 'Threes' },
  { pattern: /\bassists?\b/i, marketType: 'assists', label: 'Assists' },
  { pattern: /\brebounds?\b/i, marketType: 'rebounds', label: 'Rebounds' },
  { pattern: /\bpoints?|\bpts?\b/i, marketType: 'points', label: 'Points' },
];

const NFL_MARKETS = new Set<MarketType>([
  'passing_yards',
  'passing_tds',
  'rushing_yards',
  'rushing_receiving_yards',
  'receiving_yards',
  'receptions',
  'carries',
  'anytime_td',
]);

const ALT_DESCRIPTOR = /^(.+?)\s*[-–—]\s*ALT\s+(PASSING|RUSHING|RECEIVING|RUSHING\s*\+\s*RECEIVING)\s+(YDS?|YARDS?|TDS?|TOUCHDOWNS?|ATTEMPTS?|RECEPTIONS?)$/i;
const ALT_RECEPTIONS_DESCRIPTOR = /^(.+?)\s*[-–—]\s*ALT\s+RECEPTIONS?$/i;
const GENERIC_PLUS_PROP = /^(.+?)\s+(\d+(?:\.\d+)?)\+\s+(YARDS?|RECEPTIONS?|CARRIES|PASSING\s+TOUCHDOWNS?)(?:\s+([+-]\d{2,5}))?(?:\s+([A-Z]{2,4}\s*@\s*[A-Z]{2,4}))?$/i;

function sanitizeSportsbookLine(input: string): string {
  const afterBreadcrumb = input.includes('>') ? input.split('>').at(-1) ?? input : input;
  return afterBreadcrumb
    .replace(/^[^A-Za-z0-9]+/, '')
    .replace(/^[^A-Za-z]*["“”]\s*(?=[A-Z])/, '')
    .replace(/^[A-Z]\s+[©®]\s*(?=[A-Z])/i, '')
    .replace(/^\d+\s+(?=[A-Z][A-Za-z'.-]+\s+[A-Z])/, '')
    .replace(/^Te\s+(?=[A-Z][A-Za-z'.-]+\s+[A-Z])/, '')
    .replace(/\[[A-Za-z0-9]+\b/g, '')
    .replace(/[©®]+/g, ' ')
    .replace(/[&)\]]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalMarket(input: string): { marketType: MarketType; marketLabel: string; inferred: boolean } {
  for (const token of MARKET_TOKEN_MAP) {
    if (token.pattern.test(input)) {
      return { marketType: token.marketType, marketLabel: token.label, inferred: false };
    }
  }
  return { marketType: asMarketType(undefined, 'points'), marketLabel: 'Needs review', inferred: true };
}

function normalizePlayerName(input: string): string {
  return input
    .replace(/[|*_~`]+/g, ' ')
    .replace(/[.,;:!?]+$/g, '')
    .replace(/[+-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function comparablePlayer(input: string): string {
  return normalizePlayerName(input)
    .toLowerCase()
    .replace(/[^a-z0-9']/g, '');
}

function samePlayer(left: string, right: string): boolean {
  const a = comparablePlayer(left);
  const b = comparablePlayer(right);
  return a === b || (Math.min(a.length, b.length) >= 6 && (a.startsWith(b) || b.startsWith(a)));
}

// OCR may substitute characters in a repeated name. Match only locally,
 // require a shared surname or a single missing character, and keep the
 // primary visible name. Never use this to join independent selections.
function nearbyOcrPlayer(left: string, right: string): boolean {
  if (samePlayer(left, right)) return true;
  const a = comparablePlayer(left), b = comparablePlayer(right);
  if (Math.min(a.length, b.length) < 8) return false;
  const aa = left.toLowerCase().split(/\s+/), bb = right.toLowerCase().split(/\s+/);
  const surname = aa.at(-1);
  if (surname && surname.length >= 4 && surname === bb.at(-1) &&
      aa[0]!.length >= 4 && aa[0]!.length === bb[0]!.length &&
      aa[0]![0] === bb[0]![0] &&
      [...aa[0]!].filter((c, i) => c !== bb[0]![i]).length <= 2) return true;
  if (Math.abs(a.length - b.length) !== 1) return false;
  const longer = a.length > b.length ? a : b, shorter = a.length > b.length ? b : a;
  return [...longer].some((_, i) => longer.slice(0, i) + longer.slice(i + 1) === shorter);
}

function descriptorMarket(line: string): { player: string; market: string } | null {
  const receptions = line.match(ALT_RECEPTIONS_DESCRIPTOR);
  if (receptions?.[1]) {
    return { player: normalizePlayerName(receptions[1]), market: 'receptions' };
  }
  const match = line.match(ALT_DESCRIPTOR);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  const family = match[2].toLowerCase();
  const unit = match[3].toLowerCase();
  let market = `${family.replace(/\s*\+\s*/g, ' + ')} yards`;
  if (unit.startsWith('td') || unit.startsWith('touchdown')) market = 'passing touchdowns';
  else if (unit.startsWith('attempt')) market = 'carries';
  else if (unit.startsWith('reception')) market = 'receptions';
  return { player: normalizePlayerName(match[1]), market };
}

// Merge only adjacent recognizable split-row OCR fragments.
function isStandalonePlayer(row: string): boolean {
  if (!/^[A-Z][A-Za-z'.-]+(?:\s+(?:[A-Z][A-Za-z'.-]+|II|III|IV)){1,3}$/.test(row)) return false;
  if (/\b(?:sportsbook|parlay|draftkings|fanduel|prizepicks|my bets|open|settled|cash out|payout|game total|same game|total wager|total return|your bets|bet slip)\b/i.test(row)) return false;
  return true;
}
function isDirectionalMarketRow(row: string): boolean {
  return /^(?:(?:over|under)\s+\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*\+)\s+/i.test(row) &&
    !canonicalMarket(row).inferred;
}
function pricedMoneylineSelection(row: string): boolean {
  // The price is part of the selection title, not a game score or the
  // headline parlay price. Demand the separate MONEYLINE label as well.
  return /^[A-Z][A-Za-z0-9'.&-]*(?:\s+[A-Za-z0-9][A-Za-z0-9'.&-]*){0,5}\s+[+-][1-9]\d{2,4}$/i.test(row) &&
    !/\b(?:parlay|payout|potential|pending|returned|risk|bet placed|stake|wager|moneyline)\b/i.test(row);
}
function isIsolatedOdds(row: string): boolean {
  return /^[+-]\d{3,5}$/.test(row);
}

function coalesceSportsbookFragments(lines: string[]): string[] {
  const output: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const current = sanitizeSportsbookLine(lines[index]!);
    const following = index + 1 < lines.length ? sanitizeSportsbookLine(lines[index + 1]!) : '';
    if (isStandalonePlayer(current) && isDirectionalMarketRow(following)) {
      const third = index + 2 < lines.length ? lines[index + 2]!.trim() : '';
      const standaloneOdds = isIsolatedOdds(third) ? ' ' + third : '';
      output.push(current + ' ' + following + standaloneOdds);
      index += standaloneOdds ? 2 : 1;
      continue;
    }
    // DraftKings often puts MONEYLINE and PRA ladder targets on their own row.
    if ((isStandalonePlayer(current) || pricedMoneylineSelection(current)) && /^moneyline$/i.test(following)) {
      output.push(current + ' moneyline');
      index += 1;
      continue;
    }
    const main = current.match(GENERIC_PLUS_PROP);
    let descriptor: ReturnType<typeof descriptorMarket> = null;
    let descriptorEnd = index;

    if (main) {
      // Progress-bar numbers and icon OCR are not independent selections.
      // Look for a descriptor start, then allow up to two wrapped lines.
      for (let start = index + 1; start <= Math.min(index + 5, lines.length - 1); start += 1) {
        const row = sanitizeSportsbookLine(lines[start]!);
        if (GENERIC_PLUS_PROP.test(row) || /\b(?:over|under)\s+\d/i.test(row)) break;
        if (!/[-–—]\s*ALT\b/i.test(row)) {
          if (looksLikeCandidateLeg(row) || (/[a-z]{3,}\s+[a-z]{3,}/i.test(row))) break;
          continue;
        }
        for (let end = start; end <= Math.min(start + 2, lines.length - 1); end += 1) {
          const fragment = sanitizeSportsbookLine(lines[end]!);
          if (end > start && (GENERIC_PLUS_PROP.test(fragment) || /[-–—]\s*ALT\b/i.test(fragment))) break;
          const joined = lines.slice(start, end + 1).map(sanitizeSportsbookLine).join(' ');
          const candidate = descriptorMarket(joined);
          if (candidate && main[1] && nearbyOcrPlayer(main[1], candidate.player)) {
            descriptor = candidate;
            descriptorEnd = end;
            break;
          }
        }
        // Do not cross a descriptor belonging to a different player.
        break;
      }
    }

    if (main?.[1] && main[2] && descriptor) {
      const player = normalizePlayerName(main[1]);
      const threshold = main[2];
      const odds = main[4] ? ` ${main[4]}` : '';
      const teams = main[5] ? ` ${main[5]}` : '';
      output.push(`${player} ${threshold}+ ${descriptor.market}${odds}${teams}`);
      index = descriptorEnd;
      continue;
    }

    output.push(current);
  }
  return output;
}

function parseDirection(input: string): 'over' | 'under' {
  if (/\bunder\b/i.test(input)) return 'under';
  return 'over';
}

function parseThreshold(input: string): { threshold?: number; ladder: boolean } {
  const plus = input.match(/(\d+(?:\.\d+)?)\s*\+/i);
  if (plus) return { threshold: Number(plus[1]), ladder: true };

  const decimal = input.match(/\b(over|under)\s*(\d+(?:\.\d+)?)/i) ?? input.match(/\b(\d+(?:\.\d+)?)\b/);
  if (decimal) return { threshold: Number(decimal[2] ?? decimal[1]), ladder: false };

  return { threshold: undefined, ladder: false };
}

function parseOdds(input: string): string | undefined {
  const odds = input.match(/(^|\s)([+-]\d{2,5})(?=\s|$)/);
  return odds?.[2];
}

function parseTeams(input: string): { teams?: string; gameId?: string } {
  // A repeated player/ALT market descriptor is never a matchup.
  if (/[-–—]\s*ALT\b/i.test(input)) return {};
  const atMatch = input.match(/\b([A-Z]{2,4})\s*@\s*([A-Z]{2,4})\b/);
  if (atMatch?.[1] && atMatch?.[2]) {
    return { teams: `${atMatch[1]} @ ${atMatch[2]}`, gameId: `${atMatch[1]}@${atMatch[2]}` };
  }

  const vsMatch = input.match(/(?:^|\s)([A-Z]{2,4})\s+(?:vs\.?|v\.?|-)\s+([A-Z]{2,4})(?=\s|$)/);
  if (vsMatch?.[1] && vsMatch?.[2]) {
    const home = vsMatch[1].toUpperCase();
    const away = vsMatch[2].toUpperCase();
    return { teams: `${home} @ ${away}`, gameId: `${home}@${away}` };
  }

  return {};
}

function inferPlayer(input: string): string {
  const stripped = input
    .replace(/(^|\s)[+-]\d{2,5}\b/g, ' ')
    .replace(/\b(OVER|UNDER)\b.*$/i, '')
    .replace(/\bTO\s+(SCORE|RECORD)\b.*$/i, '')
    .replace(/\b\d+(?:\.\d+)?\+?\b/g, '')
    .replace(/\b(?:rushing|rush)\s*\+\s*(?:receiving|rec)\s+(?:yards?|yds?)\b/gi, '')
    .replace(/\b(POINTS?|PTS?|ASSISTS?|ASTS?|REBOUNDS?|REBS?|PRA|THREES?|MONEYLINE|PASS(?:ING)?\s+(?:YARDS?|YDS?|TDS?|TOUCHDOWNS?)|RUSH(?:ING)?\s+(?:YARDS?|YDS?|ATTEMPTS?)|RECEIV(?:ING)?\s+(?:YARDS?|YDS?)|REC\s+(?:YARDS?|YDS?)|RECEPTIONS?|CATCHES|CARRIES|ANYTIME\s+(?:TD|TOUCHDOWN))\b/gi, '')
    .replace(/\bALT\b/gi, '')
    .replace(/\b(?:yards?|yds?)\b/gi, '')
    .replace(/\b([A-Z]{2,4})\s*@\s*([A-Z]{2,4})\b/g, '')
    .replace(/\s*\+\s*/g, ' ')
    .trim();

  const cleaned = normalizePlayerName(stripped);
  if (cleaned.length > 1) return cleaned;

  const prefix = input.split(/\s+(OVER|UNDER|TO)\b/i)[0] ?? '';
  return normalizePlayerName(prefix) || 'Needs review';
}

function confidenceFor(input: { player: string; inferredMarket: boolean; threshold?: number; unresolved: boolean }): ParseConfidence {
  if (input.unresolved || input.player === 'Needs review') return 'low';
  if (input.threshold == null) return 'low';
  if (input.inferredMarket) return 'medium';
  return 'high';
}

function nonEmptyLines(rawText: string): string[] {
  return rawText.split('\n').map((line) => line.trim()).filter(Boolean);
}

const PARLAY_HEADING = /^(?:\d{1,2}(?:\s+|-)legs?\s+)?(?:same game parlay|sgp|parlay)(?=\s|\+|$)/i;

function looksLikeCandidateLeg(line: string): boolean {
  if (PARLAY_HEADING.test(line)) return false;
  if (/^(?:\d+(?:\.\d+)?\s*)?(?:PTS?|POINTS?)\s+(?:PENDING|EARNED|REWARDED|AVAILABLE|SETTLED)\b/i.test(line)) return false;
  // Collapsed summaries such as TEAM MONEYLINE, TEAM MONEYLINE are not
  // independent detail rows and expose neither underlying selection price.
  if (line.includes(',') && line.split(',').every((part) => /\bmoneyline\s*$/i.test(part.trim()))) return false;
  if (/^moneyline$/i.test(line)) return false;
  if (/^\d{1,2}\s+leg\s+same game parlay\+|\bmarkets?\s+combo\b|^combo\s*[·•]|^\+\d+\s+more markets?\b/i.test(line)) return false;
  if (!canonicalMarket(line).inferred) return true;
  if (/\b(over|under)\s+\d+(?:\.\d+)?\b/i.test(line)) return true;
  if (/\b\d+(?:\.\d+)?\+\s+(?:yards?|receptions?|carries|passing\s+touchdowns?)\b/i.test(line)) return true;

  const americanOdds = /(^|\s)[+-]\d{2,5}\b/.test(line);
  const withoutOdds = line.replace(/(^|\s)[+-]\d{2,5}\b/g, ' ');
  if (americanOdds && /\d+(?:\.\d+)?/.test(withoutOdds) && /[A-Za-z]{3}/.test(withoutOdds)) return true;
  return false;
}

function unresolvedFallback(rawText: string, sourceHint: string): TrackedTicketLeg[] {
  return [{
    legId: 'leg-1',
    league: 'Unknown',
    player: 'Needs review',
    rawPlayer: '',
    marketType: 'points',
    marketLabel: 'Needs review',
    threshold: 0,
    direction: 'over',
    source: sourceHint,
    parseConfidence: 'low',
    needsReview: true,
    rawText: rawText.trim() || 'Unparsed leg',
  }];
}

/**
 * Kalshi's displayed percentages represent contract quotes, not conventional
 * American odds. Return review-only candidates with quotedContractPercent,
 * never an invented implied probability or a synthetic betting payout.
 */
function cleanKalshiRow(input: string): string {
  return input.trim().replace(/^(?:(?:\[\s*\]|\d{1,2}\]|[@©®&•])\s*)+/, '')
    // A standalone numeric OCR icon is not part of a selection name.
    .replace(/^\d{1,2}\s+(?=[A-Za-z].+\bto\s+win\b)/i, '')
    .replace(/\s+/g, ' ').trim();
}
function kalshiQuote(raw: string | undefined): number | undefined {
  if (raw == null) return undefined;
  const quote = Number(raw);
  return Number.isInteger(quote) && quote >= 0 && quote <= 100 ? quote : undefined;
}

function parseKalshiCandidates(rawLines: string[], sourceHint: string): TrackedTicketLeg[] {
  const candidates: TrackedTicketLeg[] = [];
  let league = 'Unknown';
  let matchup: string | undefined;
  for (let index = 0; index < rawLines.length; index += 1) {
    const raw = rawLines[index]!;
    let row = cleanKalshiRow(raw);
    const following = rawLines[index + 1] ? cleanKalshiRow(rawLines[index + 1]!) : '';
    // Some narrow screens wrap a team and its contract onto separate rows.
    if (/^[A-Z][A-Za-z'.&-]*(?:\s+[A-Za-z0-9][A-Za-z0-9'.&-]*){0,5}$/.test(row) &&
        !/\b(?:kalshi|combo|markets?|total|open|closed|positions?|cost|payout|cash|at|vs|versus)\b/i.test(row) &&
        /^to\s+win(?:\s*[\x3a@\u2014\u2013\x2d]?\s*(?:\d{1,3}\s*%|[—–-]))?$/i.test(following)) {
      row += ' ' + following;
      index += 1;
    }
    // A standalone percent immediately after a win row is that row's
    // displayed quote. A separator or placeholder must stay unknown.
    const quoteLine = rawLines[index + 1]?.trim();
    if (/\bto\s+win\s*:?$/i.test(row) && quoteLine && /^(?:\d{1,3}\s*%|[—–-])$/.test(quoteLine)) {
      row += ' ' + quoteLine;
      index += 1;
    }
    if (/^(?:NCAA Football|College Football|CFB)$/i.test(row)) { league = 'NCAAF'; matchup = undefined; continue; }
    if (/^NBA$/i.test(row)) { league = 'NBA'; matchup = undefined; continue; }
    if (/^NHL$/i.test(row)) { league = 'NHL'; matchup = undefined; continue; }
    if (/^NFL$/i.test(row)) { league = 'NFL'; matchup = undefined; continue; }
    if (/^(?:NCAA Basketball|College Basketball)$/i.test(row)) { league = 'NCAAB'; matchup = undefined; continue; }
    if (/\b(?:at|vs\.?|versus)\b/i.test(row) && !/\bto win\b|\bpoints\b/i.test(row) &&
        row.length >= 8 && row.length <= 100) {
      matchup = row;
      continue;
    }
    const sidePrefix = row.match(/^(yes|no)\s*[·:–-]\s*/i);
    const contractSide = sidePrefix?.[1]?.toLowerCase() === 'no' ? 'no' : 'yes';
    const selection = sidePrefix ? row.slice(sidePrefix[0].length) : row;
    const contractNo = selection.match(/^(.+?)\s+(win by over)\s+(\d+(?:\.\d+)?)\s+points(?:\s+(\d{1,3})\s*%)?$/i);
    if (contractNo && contractSide === 'no') {
      candidates.push({
        legId: 'leg-' + (candidates.length + 1), league, player: contractNo[1]!,
        rawPlayer: contractNo[1]!, marketType: 'spread',
        marketLabel: 'No on proposition: win by over ' + contractNo[3] + ' points',
        threshold: Number(contractNo[3]), thresholdObserved: true,
        direction: 'over', directionObserved: false,
        contractSide: 'no', unsupportedMarket: true,
        quotedContractPercent: kalshiQuote(contractNo[4]),
        odds: undefined, source: sourceHint, parseConfidence: 'low',
        needsReview: true, rawText: row, teams: matchup
      });
      continue;
    }
    const win = selection.match(/^(.+?)\s+to\s+win(?:\s*[\x3a@\u2014\u2013\x2d]?\s*(?:(\d{1,3})\s*%|[—–-]))?$/i);
    if (win && !/^(?:cost|max payout|cash|open|position)/i.test(win[1]!)) {
      candidates.push({
        legId: 'leg-' + (candidates.length + 1), league,
        player: win[1]!, rawPlayer: win[1]!,
        marketType: 'moneyline', marketLabel: 'Moneyline (contract: ' + contractSide.toUpperCase() + ')',
        threshold: 0, thresholdObserved: true, direction: 'over',
        directionObserved: contractSide === 'yes', contractSide, unsupportedMarket: contractSide === 'no',
        quotedContractPercent: kalshiQuote(win[2]),
        source: sourceHint, parseConfidence: 'medium', needsReview: true,
        rawText: row, teams: matchup
      });
      continue;
    }
    const prop = selection.match(/^(.+?)\s+(\d+(?:\.\d+)?)\s*\+\s+(threes?|pts?|points?|assists?|rebounds?|pra|touchdowns?|(?:rebs?|rebounds?)\s*\+\s*(?:asts?|assists?))(?:\s+(\d{1,3})\s*%)?$/i);
    if (prop) {
      const touchdownContract = /^touchdowns?$/i.test(prop[3]!);
      const market = touchdownContract
        ? { marketType: 'anytime_td' as MarketType, marketLabel: 'Touchdowns: ' + prop[2] + '+ (special contract)', inferred: false }
        : canonicalMarket(prop[3]!);
      const unsupported = touchdownContract || contractSide === 'no';
      candidates.push({
        legId: 'leg-' + (candidates.length + 1), league,
        player: prop[1]!, rawPlayer: prop[1]!,
        marketType: market.marketType, marketLabel: market.marketLabel,
        unsupportedMarket: unsupported,
        threshold: Number(prop[2]), thresholdObserved: true,
        direction: 'over', directionObserved: contractSide === 'yes', contractSide,
        quotedContractPercent: kalshiQuote(prop[4]),
        source: sourceHint, parseConfidence: unsupported ? 'low' : 'medium', needsReview: true,
        rawText: row, teams: matchup
      });
    }
  }
  return candidates;
}

/**
 * PrizePicks "fantasy score" and special pick'em projections are not
 * silently coerced into points or conventional American odds.
 */
function parsePrizePicksCandidates(rawLines: string[], sourceHint: string): TrackedTicketLeg[] {
  const candidates: TrackedTicketLeg[] = [];
  let league = 'Unknown';
  for (let index = 0; index < rawLines.length; index += 1) {
    const raw = rawLines[index]!.replace(/\s+/g, ' ').trim();
    if (/^NBA$/i.test(raw)) { league = 'NBA'; continue; }
    if (/^(?:CFB|NCAAF)$/i.test(raw)) { league = 'NCAAF'; continue; }
    const direct = raw.match(/^(.+?)\s*[:–-]?\s+(↑|⬆|↓|⬇|more|over|less|under)\s*(\d+(?:\.\d+)?)\s+(.+)$/i);
    const candidatePlayer = isStandalonePlayer(raw) ? raw : null;
    let next = '';
    let split: RegExpMatchArray | null = null;
    let consumed = 0;
    if (candidatePlayer && !direct) {
      for (let offset = 1; offset <= 3 && index + offset < rawLines.length; offset += 1) {
        const row = rawLines[index + offset]!.replace(/\s+/g, ' ').trim();
        if (/^(↑|⬆|↓|⬇|more|over|less|under)\s*\d+(?:\.\d+)?\s+.+/i.test(row)) {
          next = row;
          split = row.match(/^(↑|⬆|↓|⬇|more|over|less|under)\s*(\d+(?:\.\d+)?)\s+(.+)$/i);
          consumed = offset;
          break;
        }
        const standaloneNumber = row.match(/^(↑|⬆|↓|⬇|more|over|less|under)\s*(\d+(?:\.\d+)?)$/i);
        if (standaloneNumber && index + offset + 1 < rawLines.length) {
          const nextMarket = rawLines[index + offset + 1]!.trim();
          if (/^(?:fantasy score|(?:rebs?|rebounds?)\s*\+\s*(?:asts?|assists?)|pra|points?|threes?|assists?)$/i.test(nextMarket)) {
            next = row + ' ' + nextMarket;
            split = next.match(/^(↑|⬆|↓|⬇|more|over|less|under)\s*(\d+(?:\.\d+)?)\s+(.+)$/i);
            consumed = offset + 1;
            break;
          }
        }
        if (/^(?:NBA|CFB|NCAAF|NFL|NHL)$/i.test(row)) break;
        if (isStandalonePlayer(row)) break;
        if (!/^[A-Z0-9#.\s-]{1,28}$/i.test(row)) break;
      }
    }
    const player = direct?.[1] ?? (split ? candidatePlayer : null);
    const side = direct?.[2] ?? split?.[1];
    const line = direct?.[3] ?? split?.[2];
    const marketRaw = direct?.[4] ?? split?.[3];
    if (!player || !side || !line || !marketRaw) continue;
    const market = canonicalMarket(marketRaw);
    const unsupported = /fantasy\s*score|demon|goblin|special/i.test(marketRaw) || market.inferred;
    const normalizedPlayer = normalizePlayerName(player);
    candidates.push({
      legId: 'leg-' + (candidates.length + 1), league, player: normalizedPlayer, rawPlayer: player,
      marketType: market.marketType,
      marketLabel: unsupported ? 'Unsupported pick’em market: ' + marketRaw : market.marketLabel,
      unsupportedMarket: unsupported, threshold: Number(line),
      thresholdObserved: true, direction: /^(?:↓|⬇|less|under)$/i.test(side) ? 'under' : 'over', directionObserved: true,
      source: sourceHint, parseConfidence: unsupported ? 'low' : 'medium',
      needsReview: true, rawText: direct ? raw : raw + ' ' + next
    });
    if (split) index += consumed;
  }
  return candidates;
}

export function parseSlipTextToLegs(rawText: string, sourceHint: string): TrackedTicketLeg[] {
  const rawLines = nonEmptyLines(rawText);
  if (rawLines.length === 0) return unresolvedFallback(rawText, sourceHint);
  const ticketFormat = inspectScreenshotTicket(rawText).format;
  if (ticketFormat === 'kalshi_combo') {
    const legs = parseKalshiCandidates(rawLines, sourceHint);
    return legs.length ? legs : unresolvedFallback(rawText, sourceHint);
  }
  if (ticketFormat === 'prizepicks_lineup') {
    const legs = parsePrizePicksCandidates(rawLines, sourceHint);
    return legs.length ? legs : unresolvedFallback(rawText, sourceHint);
  }

  const leagueHeaders = new Set(
    rawLines.filter((row) => /^(?:NFL|NBA)$/i.test(row.trim()))
      .map((row) => row.trim().toUpperCase())
  );
  const uniqueHeaderLeague = leagueHeaders.size === 1 ? [...leagueHeaders][0] : undefined;
  const isSgp = ticketFormat === 'same_game_parlay' || ticketFormat === 'draftkings_sgp_plus';
  let matchup: string | undefined;
  const candidates = coalesceSportsbookFragments(rawLines).flatMap((line) => {
    const isCandidate = looksLikeCandidateLeg(line);
    if (isSgp) {
      // Keep the visible matchup as reviewable source context.
      if (!isCandidate && /^.{3,70}\s+@\s+.{3,70}$/.test(line)) {
        matchup = line;
        return [];
      }
      if (PARLAY_HEADING.test(line) || /^(?:includes:|other selections|(?:single|straight) bets?)\b/i.test(line)) {
        matchup = undefined;
      }
    }
    return isCandidate ? [{ line, matchup }] : [];
  });
  if (candidates.length === 0) return unresolvedFallback(rawText, sourceHint);

  return candidates.map(({ line, matchup }, index) => {
    const { marketType, marketLabel, inferred } = canonicalMarket(line);
    const direction = parseDirection(line);
    const parsedThreshold = marketType === 'moneyline'
      ? { threshold: 0, ladder: false }
      : marketType === 'anytime_td'
      ? { threshold: 1, ladder: false }
      : parseThreshold(line);
    const odds = parseOdds(line);
    const player = inferPlayer(line);
    const teamDetails = parseTeams(line);
    const unresolved = parsedThreshold.threshold == null || marketLabel === 'Needs review';
    const parseConfidence = confidenceFor({
      player,
      inferredMarket: inferred,
      threshold: parsedThreshold.threshold,
      unresolved,
    });
    const league = /\bNFL\b/i.test(line) ? 'NFL' : /\bNBA\b/i.test(line) ? 'NBA'
      : NFL_MARKETS.has(marketType) ? 'NFL' : uniqueHeaderLeague ?? 'Unknown';
    const directionObserved = marketType === 'anytime_td' || marketType === 'moneyline' ||
      /\b(?:over|under)\b|\d+(?:\.\d+)?\s*\+/i.test(line);
    const thresholdObserved = parsedThreshold.threshold != null;
    const requiresReview = league === 'Unknown' || parseConfidence === 'low' ||
      !directionObserved || !thresholdObserved;

    return {
      legId: `leg-${index + 1}`,
      league,
      player,
      rawPlayer: player,
      marketType,
      marketLabel,
      threshold: parsedThreshold.threshold ?? 0,
      direction,
      directionObserved,
      thresholdObserved,
      odds,
      source: sourceHint,
      parseConfidence,
      needsReview: requiresReview,
      unsupportedMarket: inferred && !GENERIC_PLUS_PROP.test(line) || undefined,
      rawText: line,
      ladder: parsedThreshold.ladder,
      teams: teamDetails.teams ?? matchup,
      gameId: teamDetails.gameId ?? (matchup ? 'screenshot:' + matchup.toLowerCase().replace(/\s+/g, ' ').trim() : undefined),
    };
  });
}
