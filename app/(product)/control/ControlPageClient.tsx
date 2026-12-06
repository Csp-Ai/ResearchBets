'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';

import type { ResearchRunDTO } from '@/src/core/run/researchRunDTO';
import { useDraftSlip } from '@/src/hooks/useDraftSlip';
import { useNervousSystem } from '@/src/components/nervous/NervousSystemContext';
import { appendQuery } from '@/src/components/landing/navigation';
import { SlipIntelBar } from '@/src/components/slips/SlipIntelBar';
import { CockpitHeader } from '@/src/components/cockpit/CockpitHeader';
import { CockpitShell } from '@/src/components/cockpit/CockpitShell';
import { AliveEmptyState } from '@/src/components/ui/AliveEmptyState';
import {
  REVIEW_DEMO_SAMPLE_NAME,
  REVIEW_DEMO_SAMPLE_TEXT,
  type ReviewPostMortemResult,
  type ReviewProvenance,
  runReviewIngestion
} from '@/src/core/control/reviewIngestion';
import { buildShareRunHref } from '@/src/core/trace/shareHref';

const ReviewPanel = dynamic(() => import('./ReviewPanel').then((m) => m.ReviewPanel), {
  ssr: false,
  loading: () => (
    <div className="rounded-lg border border-white/10 bg-slate-950/50 p-3 text-sm text-slate-300">
      Loading review panel…
    </div>
  )
});

type Tab = 'live' | 'review';

export function ControlPageClient() {
  const search = useSearchParams();
  const initialTab = search.get('tab') === 'review' ? 'review' : 'live';
  const [tab, setTab] = useState<Tab>(initialTab);
  const { slip, slip_id: draftSlipId } = useDraftSlip();
  const nervous = useNervousSystem();
  const [outcome, setOutcome] = useState<'win' | 'loss' | 'push'>('loss');
  const [postmortem, setPostmortem] = useState<ReviewPostMortemResult | null>(null);
  const [retroDto, setRetroDto] = useState<ResearchRunDTO | null>(null);
  const sampleStarted = useRef(false);
  const [reviewInputLabel, setReviewInputLabel] = useState('');
  const [reviewProvenance, setReviewProvenance] = useState<ReviewProvenance | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewStatus, setReviewStatus] = useState<'idle' | 'running'>('idle');
  const [latestTrace, setLatestTrace] = useState<string | null>(null);
  const [shareStatus, setShareStatus] = useState<'idle' | 'done' | 'error'>('idle');

  const riskDelta = useMemo(() => {
    if (slip.length === 0) return 0;
    const avg = slip.reduce((sum, leg) => sum + (leg.confidence ?? 0.58), 0) / slip.length;
    return Math.round((avg - 0.6) * 100);
  }, [slip]);

  // The legacy pipeline can transmit its input. Keep it fixture-only;
  // real slips go through the on-device ingestion and Autopsy flow.
  const runDemoReview = useCallback(
    async () => {
      const inputLabel = REVIEW_DEMO_SAMPLE_NAME;
      setReviewStatus('running');
      setReviewError(null);
      setReviewProvenance(null);
      try {
        const [{ runSlip }, { runStore }, { toResearchRunDTOFromRun }] = await Promise.all([
          import('@/src/core/pipeline/runSlip'),
          import('@/src/core/run/store'),
          import('@/src/core/run/researchRunDTO')
        ]);
        const result = await runReviewIngestion({
          text: REVIEW_DEMO_SAMPLE_TEXT,
          outcome,
          mode: 'demo',
          sourceHint: 'demo',
          inputLabel
        },
          { runSlip, runStore, toResearchRunDTOFromRun }
        );

        setRetroDto(result.dto);
        setReviewInputLabel(result.inputLabel);
        setReviewProvenance(result.provenance);
        setPostmortem(result.postmortem);
      } catch (error) {
        setRetroDto(null);
        setPostmortem(null);
        setReviewInputLabel(inputLabel);
        setReviewProvenance(error instanceof Error && 'provenance' in error ? (error as { provenance?: ReviewProvenance }).provenance ?? null : null);
        setReviewError(error instanceof Error ? error.message : 'Review ingestion failed.');
      } finally {
        setReviewStatus('idle');
      }
    },
    [outcome]
  );

  useEffect(() => {
    void import('@/src/core/run/store')
      .then(({ runStore }) => runStore.listRuns(1))
      .then((runs) => setLatestTrace(runs[0]?.trace_id ?? null));
  }, []);

  useEffect(() => {
    if (search.get('sample') === '1' && tab === 'review' && !sampleStarted.current) {
      sampleStarted.current = true;
      void runDemoReview();
    }
  }, [runDemoReview, search, tab]);

  const shareRun = useCallback(async () => {
    const shareHref = buildShareRunHref(nervous, retroDto?.trace_id ?? latestTrace);
    if (!shareHref || typeof navigator === 'undefined' || !navigator.clipboard) {
      setShareStatus('error');
      return;
    }
    try {
      await navigator.clipboard.writeText(shareHref);
      setShareStatus('done');
      window.setTimeout(() => setShareStatus('idle'), 1200);
    } catch {
      setShareStatus('error');
    }
  }, [latestTrace, nervous, retroDto?.trace_id]);

  return (
    <CockpitShell>
      <CockpitHeader
        title="Control Room"
        purpose="After loop: track live posture, review outcomes, and feed back process fixes."
        ctas={
          <>
            <Link
              href={nervous.toHref('/today')}
              className="rounded-lg border border-white/20 px-3 py-1.5 text-sm text-slate-100 hover:bg-white/5"
            >
              Build from Board
            </Link>
            {latestTrace ? (
              <Link
                href={appendQuery(nervous.toHref('/stress-test'), {
                  trace_id: latestTrace,
                  slip_id: draftSlipId
                })}
                className="rounded-lg border border-cyan-300/60 bg-cyan-400 px-3 py-1.5 text-sm text-slate-950"
              >
                Open latest run
              </Link>
            ) : null}
            <Link
              href={appendQuery(nervous.toHref('/stress-test'), { demo: '1' })}
              className="rounded-lg border border-white/20 px-3 py-1.5 text-sm text-slate-100 hover:bg-white/5"
            >
              Try sample slip (demo)
            </Link>
          </>
        }
        strip={{ mode: nervous.mode, traceId: latestTrace ?? nervous.trace_id }}
      />

      <div className="flex gap-2 rounded-xl bg-slate-900/70 p-1 w-fit">
        <button
          type="button"
          onClick={() => setTab('live')}
          className={`rounded-lg px-3 py-1.5 text-sm ${tab === 'live' ? 'bg-cyan-400 text-slate-950' : 'text-slate-300'}`}
        >
          Live
        </button>
        <button
          type="button"
          onClick={() => setTab('review')}
          className={`rounded-lg px-3 py-1.5 text-sm ${tab === 'review' ? 'bg-cyan-400 text-slate-950' : 'text-slate-300'}`}
        >
          Review
        </button>
      </div>

      {tab === 'live' ? (
        <div className="rounded-xl border border-white/10 bg-slate-900/60 p-4 space-y-3">
          <h2 className="text-lg font-semibold">Control Room: Live</h2>
          <SlipIntelBar legs={slip} />
          {slip.length === 0 ? (
            <>
              <AliveEmptyState
                title="No active run yet"
                message="Open latest run, try a deterministic sample, or build from Board to start live tracking."
                actions={
                  <>
                    {latestTrace ? (
                      <Link
                        href={appendQuery(nervous.toHref('/stress-test'), {
                          trace_id: latestTrace,
                          slip_id: draftSlipId
                        })}
                        className="rounded bg-cyan-400 px-3 py-2 text-sm font-medium text-slate-950"
                      >
                        Open latest run
                      </Link>
                    ) : null}
                    <Link
                      href={appendQuery(nervous.toHref('/stress-test'), { demo: '1' })}
                      className="rounded border border-white/20 px-3 py-2 text-sm"
                    >
                      Try sample slip (demo)
                    </Link>
                    <Link
                      href={nervous.toHref('/today')}
                      className="rounded border border-white/20 px-3 py-2 text-sm"
                    >
                      Build from Board
                    </Link>
                  </>
                }
              />
              <section className="rounded-lg border border-white/10 bg-slate-950/50 p-3 text-sm text-slate-300">
                <h3 className="text-sm font-semibold text-slate-100">Run timeline</h3>
                <p className="mt-1 text-xs text-slate-400">
                  Demo sample: Scout submitted → legs extracted → weakest-leg note recorded.
                </p>
              </section>
            </>
          ) : (
            <>
              <p className="text-sm text-slate-300">
                Pregame → live confidence delta:{' '}
                <span className={riskDelta >= 0 ? 'text-emerald-300' : 'text-amber-300'}>
                  {riskDelta >= 0 ? '+' : ''}
                  {riskDelta}%
                </span>
              </p>
              <ul className="space-y-2 text-sm">
                {slip.map((leg) => (
                  <li
                    key={leg.id}
                    className="rounded-lg border border-white/10 bg-slate-950/50 p-3"
                  >
                    <p className="font-medium">
                      {leg.player} {leg.marketType} {leg.line} {leg.odds ?? ''}
                    </p>
                    <p className="text-xs text-slate-400">
                      Game status: Monitoring • Risk shift:{' '}
                      {riskDelta >= 0 ? 'stable/up' : 'watchlist'} • Hedge:{' '}
                      {riskDelta < -5 ? 'consider' : 'not needed'}
                    </p>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ) : null}

      {tab === 'review' ? (
        <div className="rounded-xl border border-white/10 bg-slate-900/60 p-4 space-y-3">
          <h2 className="text-lg font-semibold">Review</h2>
          <p className="text-sm text-slate-300">Real slips are reviewed in Ticket Autopsy. Screenshots and raw ticket text stay on this device.</p>
          <Link href={nervous.toHref('/ingest', { entry: 'autopsy' })}
            className="inline-flex min-h-11 items-center rounded-lg border border-cyan-400/50 px-4 text-sm">Review an old slip</Link>
          <div className="flex flex-wrap gap-2">
            <label className="flex items-center gap-2 text-sm">Sample outcome
              <select value={outcome}
                onChange={e => setOutcome(e.target.value as 'win' | 'loss' | 'push')}
                className="rounded border border-white/20 bg-slate-950 px-2 py-2">
                <option value="win">Win</option><option value="loss">Loss</option><option value="push">Push</option>
              </select>
            </label>
            <button type="button" onClick={() => void runDemoReview()} disabled={reviewStatus === 'running'}
              className="rounded border border-emerald-400/40 bg-emerald-500/10 px-3 py-2 text-sm font-medium text-emerald-100 disabled:opacity-60">
              Run demo sample review
            </button>
          </div>
          {reviewError ? (
            <div className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-100">
              <p className="font-medium">Demo review unavailable.</p>
              <p className="mt-1">{reviewError}</p>
              <p className="mt-1 text-xs text-rose-100/80">
                Your real slips are not affected. You can still review them in Ticket Autopsy.
              </p>
            </div>
          ) : null}

          <ReviewPanel
            retroDto={retroDto}
            uploadName={reviewInputLabel}
            provenance={reviewProvenance}
            postmortem={postmortem}
            shareStatus={shareStatus}
            onShare={() => void shareRun()}
          />
          {postmortem ? (
            <div className="grid gap-2 md:grid-cols-3">
              <div className="rounded-lg border border-white/10 bg-slate-950/50 p-3 text-xs">
                Postmortem card preview ready.
              </div>
              <button
                type="button"
                className="rounded-lg border border-white/20 bg-slate-950/50 p-3 text-xs text-left"
              >
                Rebuild without weakest legs
              </button>
              <button
                type="button"
                className="rounded-lg border border-white/20 bg-slate-950/50 p-3 text-xs text-left"
              >
                Log journal note
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </CockpitShell>
  );
}
