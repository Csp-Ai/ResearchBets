// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { NflPilotProgress } from '../NflPilotProgress';
import type { TrackedTicketLeg } from '@/src/core/track/types';

const game = { id: 91, scoreId: 93, gameKey: 'game-key', date: '2026-12-06', away: 'PHI', home: 'ARI' };
const leg: TrackedTicketLeg = {
  legId: '1', league: 'NFL', player: 'Example Receiver', marketType: 'receiving_yards',
  threshold: 42.5, direction: 'over', source: 'screenshot_reviewed', parseConfidence: 'high',
};

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it.each([
  { state: 'active', label: 'In progress' },
  { state: 'final_awaiting_grade', label: 'Final · Awaiting grade' },
])('labels a fresh $state reading as unverified and never calls the line', async ({ state, label }) => {
  const observedAt = new Date().toISOString();
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ games: [game] }))
    .mockResolvedValueOnce(Response.json({ state, playerId: 123, observedAt, yards: 42, verification: 'provider_reported' })));
  const { container } = render(<NflPilotProgress leg={leg} />);
  container.querySelector('details')!.open = true;
  fireEvent.change(screen.getByLabelText('Game date (Eastern)'), { target: { value: game.date } });
  fireEvent.click(screen.getByRole('button', { name: 'Find NFL games' }));
  fireEvent.click(await screen.findByRole('button', { name: /Check PHI at ARI/ }));
  expect(await screen.findByText(/Unknown · .* not verified/)).toBeTruthy();
  expect(screen.getByText(/SportsDataIO reports 42 receiving yards/)).toBeTruthy();
  expect(screen.getByText('Provider game status: ' + label)).toBeTruthy();
  expect(screen.queryByText(/short of the line|needs .* more|line reached|Cooked/i)).toBeNull();
});
