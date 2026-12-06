'use client';

import { useEffect, useState } from 'react';
import { screenshotMarks, selectionLabel, summarizeImportedAutopsy, type ScreenshotMark } from '@/src/core/review/importedAutopsy';
import { findLocalAutopsy, matchingAutopsyMarks, saveLocalAutopsy, type LocalAutopsyIdentity } from '@/src/core/review/localAutopsyStore';
import type { DraftSlipIngestion } from '@/src/core/slips/draftSlipStore';

const labels: Record<ScreenshotMark, string> = {
  unknown: 'Unknown / not shown',
  hit: 'Marked hit',
  miss: 'Marked miss',
  push: 'Marked push',
  void: 'Marked void',
  injury_covered: 'Injury covered',
};

export function ImportedTicketAutopsy({ ingestion, identity, onSaved }: {
  ingestion: DraftSlipIngestion;
  identity?: LocalAutopsyIdentity;
  onSaved?: () => void;
}) {
  const [marks, setMarks] = useState<ReadonlyMap<string, ScreenshotMark>>(new Map());
  const [saveStatus, setSaveStatus] = useState('');
  const slipId = identity?.slip_id;
  const traceId = identity?.trace_id;
  useEffect(() => {
    if (!slipId || !traceId) return;
    setMarks(matchingAutopsyMarks(ingestion, findLocalAutopsy({ slip_id: slipId, trace_id: traceId })));
  }, [ingestion, slipId, traceId]);

  const persist = () => {
    if (!identity) return;
    try {
      saveLocalAutopsy(identity, ingestion, marks);
      setSaveStatus('Saved on this device. These marks are not verified grades.');
      onSaved?.();
    } catch {
      setSaveStatus('Could not save on this device. Your marks are still shown here.');
    }
  };

  const review = summarizeImportedAutopsy(ingestion, marks);
  const misses = review.rows.filter(row => row.mark === 'miss');

  return (
    <section aria-label="Imported ticket autopsy" className="mt-6 space-y-4 rounded-xl border border-white/15 bg-white/5 p-4">
      <h2 className="text-xl font-semibold">Ticket Autopsy</h2>
      <p className="text-sm text-slate-300">Choose only the marks you can see on the settled slip. This is your reading of the screenshot, not a verified sportsbook grade. Marks stay in this view unless you save them on this device. They are never counted in performance history.</p>
      {review.incomplete ? <p role="status" className="text-sm text-amber-200">Partial ticket. Only confirmed selections are shown. Return to review to add missing or unreadable legs.</p> : null}
      <p aria-live="polite" className="text-sm font-semibold">{review.counts.hit} marked hit · {review.counts.miss} marked miss · {review.counts.injury_covered} injury covered · {review.counts.push} push · {review.counts.void} void · {review.counts.unknown} unknown</p>
      <ol className="space-y-2">
        {review.rows.map(({ leg, mark }) => (
          <li key={leg.legId} className="rounded-lg border border-white/10 p-3">
            <label className="block space-y-1 text-sm">
              <span className="block">{leg.player} · {selectionLabel(leg)}</span>
              <select className="min-h-11 w-full rounded bg-slate-950 px-2"
                value={mark} onChange={event => {
                  const value = event.target.value;
                  if (screenshotMarks.some(item => item === value)) {
                    setMarks(current => new Map(current).set(leg.legId, value as ScreenshotMark));
                    setSaveStatus('');
                  }
                }}>
                {screenshotMarks.map(option => <option key={option} value={option}>{labels[option]}</option>)}
              </select>
            </label>
          </li>
        ))}
      </ol>
      {identity && review.rows.length ? (
        <button type="button" onClick={persist} className="min-h-11 rounded-lg border border-sky-200/30 px-4 text-sm font-semibold">Save review on this device</button>
      ) : null}
      {saveStatus ? <p role="status" className="text-sm text-slate-300">{saveStatus}</p> : null}
      <section aria-label="Autopsy takeaways" className="space-y-2 text-sm text-slate-300">
        <h3 className="font-semibold text-white">What the slip shows</h3>
        {misses.length ? <ul className="list-disc pl-5">{misses.map(({ leg }) => <li key={leg.legId}>{leg.player} · {selectionLabel(leg)} was marked miss.</li>)}</ul>
          : <p>No misses were marked in this review. That is not proof the ticket won.</p>}
        {review.counts.injury_covered > 0 ? <p>Injury-covered selections are separate from hits and voids. Check the book’s terms and return before drawing a payout conclusion.</p> : null}
        {review.repeatedPlayers.length > 0 ? <p>Multiple selections depend on {review.repeatedPlayers.map(p => `${p.label} (${p.count})`).join(', ')}. Review what those legs assume about the same player. This does not estimate their correlation.</p> : null}
        <p>No final stats, payout, or pregame thesis are inferred from these marks.</p>
      </section>
    </section>
  );
}
