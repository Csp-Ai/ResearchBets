import 'server-only';

import { ALIAS_KEYS, CANONICAL_KEYS } from '@/src/core/env/keys';
import { readString, resolveWithAliases } from '@/src/core/env/read.server';

import type { MarketType } from '../markets/marketType';
import { buildProvenance, type DataProvenance } from '../sources/provenance';
import { computeLineConsensus } from './lineConsensus';
import type { LineWatcherResult, PlatformLine } from '../../agents/live/types';

export type ProviderHttpError = Error & {
  status?: number;
  statusCode?: number;
  retryAfterMs?: number;
  url?: string;
  provider?: string;
  host?: string;
  bodyExcerpt?: string;
  cause?: unknown;
};

interface TheOddsApiOptions {
  apiKey?: string;
  baseUrl?: string;
}

interface OddsEvent {
  id: string;
  commence_time: string;
  home_team: string;
  away_team: string;
}

interface OddsResponseEvent extends OddsEvent {
  bookmakers?: Array<{
    key: string;
    title: string;
    markets?: Array<{
      key: string;
      outcomes?: Array<{
        name: string;
        description?: string;
        point?: number;
        price?: number;
      }>;
    }>;
  }>;
}

const SOURCE = 'the-odds-api';
export const DEFAULT_ODDS_API_BASE_URL = 'https://api.the-odds-api.com/v4';

export const resolveOddsApiBaseUrl = (baseUrlOverride?: string | null): string =>
  (baseUrlOverride ?? readString(CANONICAL_KEYS.ODDS_API_BASE_URL) ?? DEFAULT_ODDS_API_BASE_URL).replace(/\/$/, '');

export const sportToKey = (sport: string): string => {
  const normalized = sport.toUpperCase();
  if (normalized === 'NBA') return 'basketball_nba';
  if (normalized === 'NFL') return 'americanfootball_nfl';
  return sport.toLowerCase();
};

const normalizeSportKey = (sport: string): string => sportToKey(sport);

export const buildOddsEventsUrl = (input: { baseUrl: string; sport: string; apiKey: string }): string => {
  const url = new URL(`${input.baseUrl.replace(/\/+$/, '')}/sports/${sportToKey(input.sport)}/events`);
  url.searchParams.set('apiKey', input.apiKey);
  return url.toString();
};

const sanitizeBody = (value: string): string =>
  value
    .replace(/api[_-]?key\s*[=:]\s*[^\s,&]+/gi, 'apiKey=[redacted]')
    .replace(/([?&]apiKey=)[^&\s]+/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .trim();

const excerptBody = (value: string): string => sanitizeBody(value).slice(0, 500);

const toProviderHttpError = (input: { status: number; url: string; bodyText: string; cause?: unknown }): ProviderHttpError => {
  const error = new Error(`odds_http_${input.status}`) as ProviderHttpError;
  error.status = input.status;
  error.statusCode = input.status;
  error.url = input.url;
  error.provider = SOURCE;
  error.host = new URL(input.url).host;
  error.bodyExcerpt = excerptBody(input.bodyText);
  if (input.cause !== undefined) error.cause = input.cause;
  return error;
};

const parseJson = <T,>(text: string): T => (text ? JSON.parse(text) : []) as T;

const mergeEventOddsPayloads = (events: OddsResponseEvent[]): OddsResponseEvent | null => {
  const first = events[0];
  if (!first) return null;

  const bookmakers = new Map<string, NonNullable<OddsResponseEvent['bookmakers']>[number]>();
  for (const event of events) {
    for (const book of event.bookmakers ?? []) {
      const existing = bookmakers.get(book.key);
      if (!existing) {
        bookmakers.set(book.key, {
          ...book,
          markets: [...(book.markets ?? [])],
        });
        continue;
      }

      const markets = new Map((existing.markets ?? []).map((market) => [market.key, market]));
      for (const market of book.markets ?? []) markets.set(market.key, market);
      bookmakers.set(book.key, { ...existing, markets: [...markets.values()] });
    }
  }

  return {
    ...first,
    bookmakers: [...bookmakers.values()],
  };
};

const trySplitMarketFallback = async <T,>(url: string, init?: RequestInit): Promise<T | null> => {
  const parsed = new URL(url);
  if (!/\/events\/[^/]+\/odds$/.test(parsed.pathname)) return null;

  const markets = (parsed.searchParams.get('markets') ?? '')
    .split(',')
    .map((market) => market.trim())
    .filter(Boolean);
  if (markets.length <= 1) return null;

  const results = await Promise.all(
    markets.map(async (market) => {
      const next = new URL(parsed.toString());
      next.searchParams.set('markets', market);
      try {
        const response = await fetch(next.toString(), init);
        const text = await response.text();
        if (!response.ok) return null;
        const data = parseJson<OddsResponseEvent>(text);
        return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
      } catch {
        return null;
      }
    }),
  );

  const merged = mergeEventOddsPayloads(
    results.filter((event): event is OddsResponseEvent => Boolean(event)),
  );
  return merged as T | null;
};

export const fetchJsonOrThrow = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(url, init);
  const text = await response.text();
  if (!response.ok) {
    const recovered = await trySplitMarketFallback<T>(url, init);
    if (recovered !== null) return recovered;
    const error = toProviderHttpError({ status: response.status, url, bodyText: text });
    const retryAfter = response.headers.get('Retry-After')?.trim();
    if (retryAfter) {
      const delay = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
      if (Number.isFinite(delay)) error.retryAfterMs = Math.max(delay, 0);
    }
    throw error;
  }
  return parseJson<T>(text);
};

export const marketToOddsApi = (marketType: MarketType): string => {
  switch (marketType) {
    case 'pra':
      return 'player_points_rebounds_assists';
    case 'ra':
      return 'player_rebounds_assists';
    case 'points':
      return 'player_points';
    case 'rebounds':
      return 'player_rebounds';
    case 'assists':
      return 'player_assists';
    case 'threes':
      return 'player_threes';
    case 'passing_yards':
      return 'player_pass_yds';
    case 'passing_tds':
      return 'player_pass_tds';
    case 'rushing_yards':
      return 'player_rush_yds';
    case 'rushing_receiving_yards':
      return 'player_rush_reception_yds';
    case 'receiving_yards':
      return 'player_reception_yds';
    case 'receptions':
      return 'player_receptions';
    case 'carries':
      return 'player_rush_attempts';
    case 'anytime_td':
      return 'player_anytime_td';
    default:
      return 'player_points';
  }
};

const toMarketType = (marketKey: string): MarketType | null => {
  const normalized = marketKey.replace(/_alternate$/, '');
  switch (normalized) {
    case 'player_points_rebounds_assists':
      return 'pra';
    case 'player_rebounds_assists':
      return 'ra';
    case 'player_points':
      return 'points';
    case 'player_rebounds':
      return 'rebounds';
    case 'player_assists':
      return 'assists';
    case 'player_threes':
      return 'threes';
    case 'player_pass_yds':
      return 'passing_yards';
    case 'player_pass_tds':
      return 'passing_tds';
    case 'player_rush_yds':
      return 'rushing_yards';
    case 'player_rush_reception_yds':
      return 'rushing_receiving_yards';
    case 'player_reception_yds':
      return 'receiving_yards';
    case 'player_receptions':
      return 'receptions';
    case 'player_rush_attempts':
      return 'carries';
    case 'player_anytime_td':
      return 'anytime_td';
    default:
      return null;
  }
};

export const buildEventOddsUrl = (input: {
  baseUrl: string;
  sport: string;
  eventId: string;
  apiKey: string;
  market: string;
  regions?: string;
  oddsFormat?: 'american' | 'decimal';
  dateFormat?: 'iso' | 'unix';
}): string => {
  const url = new URL(`${input.baseUrl.replace(/\/+$/, '')}/sports/${normalizeSportKey(input.sport)}/events/${input.eventId}/odds`);
  url.searchParams.set('apiKey', input.apiKey);
  url.searchParams.set('regions', input.regions ?? 'us');
  url.searchParams.set('markets', input.market);
  url.searchParams.set('oddsFormat', input.oddsFormat ?? 'american');
  url.searchParams.set('dateFormat', input.dateFormat ?? 'iso');
  return url.toString();
};

const isNegativeBinaryOutcome = (name: string): boolean => /^(no|under)$/i.test(name.trim());

export const parsePlatformLines = (input: {
  events: OddsResponseEvent[];
  marketType: MarketType;
}): PlatformLine[] => {
  const facts: PlatformLine[] = [];
  for (const event of input.events) {
    for (const book of event.bookmakers ?? []) {
      for (const market of book.markets ?? []) {
        const parsedMarketType = toMarketType(market.key);
        if (parsedMarketType !== input.marketType) continue;
        for (const outcome of market.outcomes ?? []) {
          const isBinary = parsedMarketType === 'anytime_td';
          if (isBinary && isNegativeBinaryOutcome(outcome.name)) continue;

          const line = typeof outcome.point === 'number' ? outcome.point : isBinary ? 1 : null;
          if (line === null) continue;

          const player = (outcome.description ?? outcome.name).trim();
          if (!player) continue;

          facts.push({
            platform: book.key,
            marketType: parsedMarketType,
            player,
            line,
            odds: typeof outcome.price === 'number' ? outcome.price : undefined,
            asOf: event.commence_time,
            sources: [
              {
                provider: SOURCE,
                url: `https://api.the-odds-api.com/v4/sports/${normalizeSportKey('NFL')}/events/${event.id}/odds`,
                retrievedAt: new Date().toISOString()
              }
            ]
          });
        }
      }
    }
  }
  return facts;
};

export const createTheOddsApiProvider = (options: TheOddsApiOptions = {}) => {
  const apiKey = options.apiKey ?? resolveWithAliases(CANONICAL_KEYS.ODDS_API_KEY, ALIAS_KEYS[CANONICAL_KEYS.ODDS_API_KEY]);
  const baseUrl = resolveOddsApiBaseUrl(options.baseUrl);

  return {
    id: SOURCE,
    async fetchEvents(input: { sport: string; fresh?: boolean }): Promise<{ events: OddsEvent[]; provenance: DataProvenance; fallbackReason?: string }> {
      if (!apiKey) {
        return { events: [], provenance: buildProvenance([]), fallbackReason: 'odds_api_key_missing' };
      }

      const sportKey = sportToKey(input.sport);
      const url = new URL(`${baseUrl}/sports/${sportKey}/events`);
      url.searchParams.set('apiKey', apiKey);
      const events = await fetchJsonOrThrow<OddsEvent[]>(url.toString(), input.fresh
        ? { cache: 'no-store', signal: AbortSignal.timeout(5_000) }
        : undefined);
      if (!Array.isArray(events)) throw new Error('odds_invalid_event_schedule');
      return {
        events,
        provenance: buildProvenance([{ provider: SOURCE, url: url.toString(), retrievedAt: new Date().toISOString() }])
      };
    },

    async fetchEventOdds(input: {
      sport: string;
      eventIds: string[];
      marketType: MarketType;
    }): Promise<{ platformLines: PlatformLine[]; provenance: DataProvenance; fallbackReason?: string }> {
      if (!apiKey) {
        return { platformLines: [], provenance: buildProvenance([]), fallbackReason: 'odds_api_key_missing' };
      }
      const eventIds = [...new Set(input.eventIds.filter(Boolean))];
      if (eventIds.length === 0) return { platformLines: [], provenance: buildProvenance([]), fallbackReason: 'event_ids_missing' };

      const market = marketToOddsApi(input.marketType);
      const firstEventId = eventIds[0];
      const refreshed: OddsResponseEvent[] = [];
      for (const eventId of eventIds) {
        const eventOddsUrl = buildEventOddsUrl({
          baseUrl,
          sport: input.sport,
          eventId,
          apiKey,
          market,
        });
        const eventOdds = await fetchJsonOrThrow<OddsResponseEvent>(eventOddsUrl);
        if (eventOdds && typeof eventOdds === 'object') refreshed.push(eventOdds);
      }

      const lines = parsePlatformLines({ events: Array.isArray(refreshed) ? refreshed : [], marketType: input.marketType });
      return {
        platformLines: lines,
        provenance: buildProvenance([{ provider: SOURCE, url: buildEventOddsUrl({ baseUrl, sport: input.sport, eventId: firstEventId!, apiKey, market }), retrievedAt: new Date().toISOString() }])
      };
    },

    computeConsensus(platformLines: PlatformLine[]): Pick<LineWatcherResult, 'consensusLine' | 'divergence' | 'provenance'> {
      return computeLineConsensus(platformLines);
    }
  };
};

export type TheOddsApiProvider = ReturnType<typeof createTheOddsApiProvider>;
