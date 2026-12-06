import { z } from 'zod';
import type { TrackedTicket } from './types';

const liveLeg = z.object({
  legId: z.string().min(1).max(200),
  league: z.string().min(1).max(24).default('NFL'),
  gameId: z.string().max(128).optional(),
  teams: z.string().max(128).optional(),
  player: z.string().min(1).max(128),
  marketType: z.string().min(1).max(64),
  threshold: z.number(),
  direction: z.enum(['over', 'under']).default('over'),
});
const mode = z.enum(['demo', 'cache', 'live']);
const ticket = z.object({
  ticketId: z.string().min(1).max(200),
  mode: mode.optional(),
  legs: z.array(liveLeg).max(40),
});
export const liveTicketRequest = z.object({
  tickets: z.array(ticket).max(20),
  mode: mode.optional(),
});
export type LiveLookupTicket = z.output<typeof ticket>;
export type LiveLookupLeg = z.output<typeof liveLeg>;

/** Provider matching only. Never serialize the whole local ticket. */
export function liveLookupTicket(item: TrackedTicket): LiveLookupTicket {
  return {
    ticketId: item.ticketId,
    mode: item.mode,
    legs: item.legs.map(({ legId, league, gameId, teams, player, marketType, threshold, direction }) => ({
      legId, league, gameId, teams, player, marketType, threshold, direction,
    })),
  };
}
