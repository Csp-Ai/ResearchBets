'use client';

import { useState, useEffect, useRef } from 'react';
import { z } from 'zod';
import {
  liveFreshnessMs, pilotGame, pilotResult, pilotDate, selectionForPilot, type PilotGame, type PilotResult,
} from '@/src/core/live/nflPulsePilot';
import type { TrackedTicketLeg } from '@/src/core/track/types';

const endpoint = (process.env.NEXT_PUBLIC_RESEARCHBETS_BASE_PATH ?? '') + '/api/live/nfl-pulse';
const gamesResponse = z.object({ games: z.array(pilotGame).max(24) });
const gameStorageKey = 'rb:nfl-pulse-links:v1';
const savedLink = z.object({ marker: z.string(), game: pilotGame });
const savedLinks = z.array(savedLink).max(20);
function readLinks() {
  return savedLinks.safeParse(JSON.parse(localStorage.getItem(gameStorageKey) ?? '[]')).data ?? [];
}
function storeLink(marker: string, game?: PilotGame) {
  try {
    const otherLinks = readLinks().filter(link => link.marker !== marker);
    localStorage.setItem(gameStorageKey, JSON.stringify(game ? [{ marker, game }, ...otherLinks].slice(0, 20) : otherLinks));
  } catch { /* Links are optional and local. */ }
}
const dateLabel = (g: PilotGame) => `${g.away} at ${g.home} · ${g.date} ET`;
const reasons = {
  event: 'The feed did not confirm this exact game.',
  player: 'The feed did not find one exact player match for this game.',
  stale: 'The provider timestamp is missing or stale.',
  provider: 'Live progress is unavailable on this deployment or from the provider.',
  feed_game_state: 'The provider has not confirmed a live or final game state.',
  feed_yards: 'The provider did not supply usable receiving yards.',
};

export function NflPilotProgress({ leg }: { leg: TrackedTicketLeg }) {
  const selectedLeg = selectionForPilot(leg);
  const marker = 'rb:nfl-pulse-game:' + leg.legId + ':' + JSON.stringify(selectedLeg);
  const [date, setDate] = useState('');
  const [games, setGames] = useState<PilotGame[]>([]);
  const [chosen, setChosen] = useState<PilotGame>();
  const [result, setResult] = useState<PilotResult>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      const saved = readLinks().find(link => link.marker === marker)?.game;
      if (saved) { setChosen(saved); setDate(saved.date); }
    } catch { /* Review still works without session storage. */ }
    return () => request.current?.abort();
  }, [marker]);

  // Never leave an in-progress value looking live beyond the provider window.
  useEffect(() => {
    if (result?.state !== 'active') return;
    const expireYards = setTimeout(
      () => setResult(current => current?.state === 'active' && current.observedAt === result.observedAt ? { state: 'unknown', reason: 'stale' } : current),
      Math.max(0, Date.parse(result.observedAt) + liveFreshnessMs - Date.now()),
    );
    const expireClock = result.clock && setTimeout(
      () => setResult(current => current === result ? { ...current, clock: undefined } : current),
      Math.max(0, Date.parse(result.clock.observedAt) + liveFreshnessMs - Date.now()),
    );
    return () => { clearTimeout(expireYards); clearTimeout(expireClock); };
  }, [result]);

  if (!selectedLeg) return null;
  const begin = () => {
    request.current?.abort();
    const current = new AbortController();
    request.current = current;
    setBusy(true); setNotice(''); setResult(undefined);
    return current;
  };
  const finish = (current: AbortController) => {
    if (request.current === current && !current.signal.aborted) setBusy(false);
  };

  const lookup = async () => {
    const current = begin();
    setGames([]); setChosen(undefined);
    storeLink(marker);
    try {
      const res = await fetch(endpoint + '?date=' + encodeURIComponent(date), { signal: current.signal, cache: 'no-store' });
      const parsed = gamesResponse.safeParse(await res.json());
      if (current.signal.aborted) return;
      if (!res.ok || !parsed.success) { setNotice('NFL games could not be loaded. Check the date or try again later.'); return; }
      setGames(parsed.data.games);
      if (!parsed.data.games.length) setNotice('No verified NFL games found for this date.');
    } catch { if (!current.signal.aborted) setNotice('NFL games could not be loaded.'); }
    finally { finish(current); }
  };

  const check = async (game: PilotGame) => {
    setChosen(game);
    storeLink(marker, game);
    const current = begin();
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: current.signal,
        body: JSON.stringify({ game, selection: selectedLeg }),
      });
      const parsed = pilotResult.safeParse(await response.json());
      if (!current.signal.aborted) setResult(parsed.success && (response.ok || parsed.data.state === 'unknown')
        ? parsed.data : { state: 'unknown', reason: 'provider' });
    } catch {
      if (!current.signal.aborted) setResult({ state: 'unknown', reason: 'provider' });
    } finally { finish(current); }
  };

  return (
    <details className="w-full rounded-lg bg-white/5 px-3 py-2">
      <summary className="min-h-11 cursor-pointer pt-3 font-medium text-cyan-100">NFL receiving-yards progress</summary>
      <div className="space-y-2">
        <p>Check the date and both teams against your slip. Provider stats are not independently verified and are not sportsbook grades.</p>
        <label className="block">Game date (Eastern)
          <input type="date" className="ml-2 min-h-11 rounded bg-slate-950 p-1.5" value={date} disabled={busy}
            onChange={e => { setDate(e.target.value); setGames([]); setChosen(undefined); setResult(undefined); setNotice('');
              storeLink(marker);
            }} />
        </label>
        <button type="button" className="min-h-11 rounded bg-white/10 px-3" disabled={busy || !pilotDate.safeParse(date).success}
          onClick={() => void lookup()}>Find NFL games</button>
        {games.map(game => <button type="button" key={game.id}
          className="ml-2 min-h-11 rounded bg-white/10 px-3" disabled={busy}
          onClick={() => void check(game)}>Check {dateLabel(game)}</button>)}
        {chosen ? <p>Selected game: {dateLabel(chosen)} <button type="button" className="min-h-11 px-2 text-cyan-100 underline"
          disabled={busy} onClick={() => void check(chosen)}>Refresh progress</button></p> : null}
        <div aria-live="polite">
          {busy ? <p>Checking provider…</p> : null}
          {notice ? <p>{notice}</p> : null}
          {result?.state === 'unknown' ? <p>Unknown · {reasons[result.reason]}</p> : null}
          {result?.state === 'not_started' ? <p>The provider lists the selected game as scheduled.</p> : null}
          {result?.state === 'active' || result?.state === 'final_awaiting_grade' ? (
            <>
              <p className="font-semibold">Unknown · {result.state === 'active' ? 'Live progress' : 'Final yardage'} is not verified</p>
              <p>SportsDataIO reports {result.yards} receiving yards. This total has not been independently checked.</p>
              <p>{result.state === 'active' ? 'Provider game status: In progress' : 'Provider game status: Final · Awaiting grade'}
                {result.clock ? ` · Q${result.clock.quarter} ${Math.floor(result.clock.timeRemainingSec / 60)}:${String(result.clock.timeRemainingSec % 60).padStart(2, '0')}` : ''}</p>
              <p>Provider stat updated {new Date(result.observedAt).toLocaleString()}</p>
            </>
          ) : null}
        </div>
      </div>
    </details>
  );
}
