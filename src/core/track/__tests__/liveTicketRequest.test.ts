import { expect, it } from 'vitest';
import { liveLookupTicket, liveTicketRequest } from '../liveTicketRequest';
import type { TrackedTicket } from '../types';

it('sends and accepts only the fields required for a live statistic match', () => {
  const item: TrackedTicket = {
    ticketId: 'fixture-ticket', sourceHint: 'legacy', createdAt: '2026-12-06T00:00:00Z',
    mode: 'live', rawSlipText: 'RAW-CANARY', cashoutValue: 100, slip_id: 'SLIP-CANARY',
    legs: [{
      legId: 'fixture-leg', player: 'Example Receiver', rawPlayer: 'RAW-PLAYER-CANARY',
      rawText: 'RAW-LEG-CANARY', gameId: 'G1', league: 'NFL', marketType: 'receiving_yards',
      direction: 'over', threshold: 49.5, source: 'synthetic', parseConfidence: 'high', odds: '+120',
    }],
  };
  const wire = liveLookupTicket(item);
  const encoded = JSON.stringify(wire);
  expect(encoded).not.toMatch(/CANARY|cashout|sourceHint|createdAt|odds/);
  expect(liveTicketRequest.parse({ tickets: [item], mode: 'live' }).tickets[0]).toEqual(wire);
  expect(wire.legs[0]).toMatchObject({ player: 'Example Receiver', gameId: 'G1', threshold: 49.5 });
});
