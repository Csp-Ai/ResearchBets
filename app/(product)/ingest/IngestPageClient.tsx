'use client';

import React, { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useNervousSystem } from '@/src/components/nervous/NervousSystemContext';
import { useDraftSlip } from '@/src/hooks/useDraftSlip';
import { appendQuery } from '@/src/components/landing/navigation';
import { Button } from '@/src/components/ui/button';
import { Surface } from '@/src/components/ui/surface';
import { SUPPORTED_MARKET_TYPES, type MarketType } from '@/src/core/markets/marketType';
import { draftSlipToTrackedTicket, reviewedTrackingBlocker } from '@/src/core/track/fromDraftSlip';
import { saveTrackedTicket } from '@/src/core/track/store';
import type { TrackedTicketLeg } from '@/src/core/track/types';
import { inspectScreenshotTicket, screenshotCoverage, type ScreenshotTicketMetadata } from '@/src/core/track/screenshotTicketMetadata';
import { DraftSlipStore, type TicketAnalysisMode } from '@/src/core/slips/draftSlipStore';
import { reconcileComboScreenshotOverlap } from '@/src/core/track/comboScreenshotOverlap';
import { summarizeScreenshotPreflight } from '@/src/core/track/screenshotPreflight';

type TicketStatus = 'proposed' | 'placed' | 'live' | 'settled' | 'unknown';
const MAX_SCREENSHOTS = 4;
const MAX_PARSE_CHARS = 20_000;
const MAX_SCREENSHOT_BYTES = 8 * 1024 * 1024;
const ACCEPTED_IMAGES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const LEAGUES = ['Unknown', 'NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'Soccer', 'Other'] as const;
const SPORTSBOOKS = ['Unknown', 'FanDuel', 'DraftKings', 'PrizePicks', 'Kalshi', 'Other'] as const;

function detectSportsbook(rawText: string): string {
  const found = [
    /\bfan\s*duel\b/i.test(rawText) ? 'FanDuel' : null,
    /\bdraft\s*kings\b/i.test(rawText) ? 'DraftKings' : null,
    /\bprize\s*picks\b/i.test(rawText) ? 'PrizePicks' : null,
    /\bkalshi\b/i.test(rawText) ? 'Kalshi' : null
  ].filter(Boolean);
  return found.length === 1 ? found[0]! : 'Unknown';
}

function keyForLeg(leg: TrackedTicketLeg): string {
  return [
    leg.player.trim().toLowerCase(), leg.marketType, leg.threshold,
    leg.direction, Boolean(leg.ladder), leg.contractSide ?? '', (leg.teams ?? leg.gameId ?? '').trim().toLowerCase()
  ].join('|');
}

function cleanParsedLegs(legs: TrackedTicketLeg[]): TrackedTicketLeg[] {
  // Preserve every OCR candidate. Identical selections on two screenshots may
  // be duplicate captures, but may also represent two intentionally distinct
  // wagers. Only the user can remove or confirm a row.
  return legs.map((leg, index) => ({
    ...leg,
    legId: 'leg-' + (index + 1),
    needsReview: Boolean(leg.needsReview)
  }));
}

function duplicateOf(leg: TrackedTicketLeg, index: number, legs: TrackedTicketLeg[]): number {
  if (!leg.player.trim() || leg.player === 'Needs review') return -1;
  const key = keyForLeg(leg);
  return legs.findIndex((item, earlier) =>
    earlier < index && item.player !== 'Needs review' && keyForLeg(item) === key
  );
}

function reviewProblem(leg: TrackedTicketLeg): string | null {
  if (!leg.player.trim() || leg.player === 'Needs review') return 'Player or team is missing';
  if (leg.unsupportedMarket && leg.marketLabel && leg.marketLabel !== 'Needs review') {
    // Users can confirm exact wording even when the contract has no market adapter.
    return null;
  }
  if (!leg.league || leg.league === 'Unknown') return 'Sport/league needs review';
  if (!SUPPORTED_MARKET_TYPES.includes(leg.marketType)) return 'Market is unsupported';
  if (leg.marketLabel === 'Needs review') return 'Market needs review';
  if (leg.marketType !== 'moneyline' && leg.directionObserved === false) return 'Direction was not visible. Choose Over or Under to confirm.';
  if (leg.marketType !== 'moneyline' && leg.thresholdObserved === false) return 'Threshold was not visible. Enter the exact line to confirm.';
  if (leg.marketType !== 'moneyline' && (!Number.isFinite(leg.threshold) || leg.threshold < 0)) return 'Threshold is missing';
  if (leg.odds && !/^[+-](?:[1-9]\d{2,4})$/.test(leg.odds)) return 'Odds are invalid. Clear them if unreadable';
  return null;
}

export default function IngestionPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nervous = useNervousSystem();
  const { replaceState, getState } = useDraftSlip();
  const forAutopsy = searchParams.get('entry') === 'autopsy';
  const fromBender = searchParams.get('entry') === 'bender';
  const prefill = useMemo(() => searchParams.get('prefill') ?? '', [searchParams]);
  const [slipText, setSlipText] = useState(prefill);
  const [showText, setShowText] = useState(Boolean(prefill));
  const [textByImage, setTextByImage] = useState<string[]>([]);
  const [origin, setOrigin] = useState<'screenshot' | 'paste'>('paste');
  const [ticketStatus, setTicketStatus] = useState<TicketStatus>('proposed');
  const [ticketMetadata, setTicketMetadata] = useState<ScreenshotTicketMetadata | null>(null);
  const [observedSportsbook, setObservedSportsbook] = useState('Unknown');
  const [selectedSportsbook, setSelectedSportsbook] = useState('Unknown');
  const [parsedCandidate, setParsedCandidate] = useState<TrackedTicketLeg[]>([]);
  const [reviewedLegs, setReviewedLegs] = useState<TrackedTicketLeg[]>([]);
  const [confirmedIds, setConfirmedIds] = useState<string[]>([]);
  const reviewSectionRef = useRef<HTMLDivElement>(null);
  const [hasParsed, setHasParsed] = useState(false);
  useEffect(() => {
    if (hasParsed) reviewSectionRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [hasParsed]);
  const [isReading, setIsReading] = useState(false);
  const [isOcrRunning, setIsOcrRunning] = useState(false);
  const [failedScreenshots, setFailedScreenshots] = useState<number[]>([]);
  const [failedScreenshotsReviewed, setFailedScreenshotsReviewed] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [savingNotice, setSavingNotice] = useState<string | null>(null);
  const walkthrough = process.env.NEXT_PUBLIC_BENDER_WALKTHROUGH === '1';
  const [saveOriginal, setSaveOriginal] = useState(false);
  const [sourceArtifactId, setSourceArtifactId] = useState<string | undefined>();
  const [sourceArtifactIds, setSourceArtifactIds] = useState<string[]>([]);
  const [canRetry, setCanRetry] = useState(false);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const uploadInput = useRef<HTMLInputElement | null>(null);
  const replacementInput = useRef<HTMLInputElement | null>(null);
  const replacementIndex = useRef(0);
  const filesRef = useRef<File[]>([]);
  const extractedByFile = useRef(new Map<File, string>());
  const savedByFile = useRef(new Map<File, string>());
  const cameraInput = useRef<HTMLInputElement | null>(null);
  const ocrWorkerRef = useRef<{ terminate: () => Promise<unknown> } | null>(null);
  const ocrControllerRef = useRef<AbortController | null>(null);
  const urlsRef = useRef<string[]>([]);
  const identityRef = useRef<{ slipId?: string; traceId?: string }>({});
  const savedToPulse = useRef(false);

  const shouldResume = searchParams.get('resume') === '1';
  const resumeSlipId = searchParams.get('slip_id');
  const resumeTraceId = searchParams.get('trace_id');
  useEffect(() => {
    if (!shouldResume) return;
    const stored = DraftSlipStore.getState();
    const reviewed = stored.ingestion;
    if ((resumeSlipId && resumeSlipId !== stored.slip_id) ||
        (resumeTraceId && resumeTraceId !== stored.trace_id)) {
      identityRef.current = {};
      setHasParsed(false); setReviewedLegs([]); setParsedCandidate([]); setConfirmedIds([]);
      setError('This draft is no longer available in this tab. Import the original ticket again to review it.');
      return;
    }
    if (!reviewed?.reviewedLegs?.length || !stored.slip_id) return;
    identityRef.current = { slipId: stored.slip_id, traceId: stored.trace_id };
    savedToPulse.current = true; // A resumed review can be amended by row, not by replacing its source text.
    setReviewedLegs(reviewed.reviewedLegs);
    setParsedCandidate(reviewed.reviewedLegs);
    setConfirmedIds(reviewed.confirmedLegs.map((leg) => leg.legId));
    setTicketMetadata(reviewed.ticketMetadata ?? null);
    setTicketStatus(reviewed.userTicketStatus);
    setObservedSportsbook(reviewed.observedSportsbook ?? 'Unknown');
    setSelectedSportsbook(reviewed.userSelectedSportsbook ?? 'Unknown');
    setOrigin(reviewed.origin);
    setFailedScreenshots(reviewed.unreadableScreenshots ?? []);
    setSourceArtifactId(reviewed.sourceArtifactId);
    setSourceArtifactIds(reviewed.sourceArtifactIds ?? []);
    setHasParsed(true);
  }, [shouldResume, resumeSlipId, resumeTraceId]);

  useEffect(() => () => {
    ocrControllerRef.current?.abort();
    void ocrWorkerRef.current?.terminate().catch(() => undefined);
    urlsRef.current.forEach((url) => URL.revokeObjectURL?.(url));
  }, []);

  const parseForReview = async (text: string, source: 'screenshot' | 'paste', screenshotParts?: Array<{ text: string; imageIndex: number }>, signal?: AbortSignal) => {
    if (!text.trim()) { setError('Add a screenshot or paste ticket text first.'); return; }
    setIsReading(true);
    setError(null);
    try {
      if (!identityRef.current.slipId) identityRef.current.slipId = crypto.randomUUID();
      if (!identityRef.current.traceId) identityRef.current.traceId = nervous.trace_id ?? crypto.randomUUID();
      const segments = source === 'screenshot' && screenshotParts?.length
        ? screenshotParts : [{ text, imageIndex: 0 }];
      // Load the existing deterministic parser only when there is something to read.
      // Neither raw text nor an original image is needed on the server for parsing.
      const { parseSlipTextToLegs } = await import('@/src/core/track/slipParser');
      if (signal?.aborted) return;
      const responses = segments.map((segment) => {
        try {
          const input = segment.text.trim();
          if (input.length > MAX_PARSE_CHARS) throw new Error('Ticket text is too long.');
          return {
            status: 'fulfilled' as const,
            value: parseSlipTextToLegs(input, source).map((leg) => ({
              ...leg,
              sourceScreenshotIndex: source === 'screenshot' && screenshotParts ? segment.imageIndex : undefined
            }))
          };
        } catch {
          return { status: 'rejected' as const };
        }
      });
      if (signal?.aborted) return;
      const successful = responses.flatMap((result) => result.status === 'fulfilled' ? result.value : []);
      const failed = responses.flatMap((result, index) =>
        result.status === 'rejected' && segments[index]?.imageIndex ? [segments[index].imageIndex] : []
      );
      if (responses.every((result) => result.status === 'rejected')) {
        setCanRetry(source === 'screenshot' && filesRef.current.length > 0);
        throw new Error('Could not read the ticket selections. Edit the text or retry.');
      }
      if (failed.length) {
        setFailedScreenshots((current) => [...new Set([...current, ...failed])].sort((a, b) => a - b));
        setFailedScreenshotsReviewed(false);
        setCanRetry(true);
      }
      const metadata = inspectScreenshotTicket(text);
      const reconciliation = source === 'screenshot' && screenshotParts
        ? reconcileComboScreenshotOverlap(successful, screenshotParts)
        : { legs: successful, overlapCount: 0, needsSeparation: false };
      const candidate = cleanParsedLegs(reconciliation.legs);
      setTicketMetadata(reconciliation.needsSeparation ? {
        ...metadata,
        declaredCountConflict: true,
        warnings: [...metadata.warnings, 'Multiple combo screenshots could not be matched safely. Verify one ticket at a time.']
      } : metadata);
      setParsedCandidate(candidate.map((leg) => ({ ...leg })));
      const observed = detectSportsbook(text);
      setObservedSportsbook(observed);
      setSelectedSportsbook(observed);
      setReviewedLegs(candidate);
      setConfirmedIds([]);
      setHasParsed(true);
      setOrigin(source);
      if (reconciliation.overlapCount > 0) {
        setNotice(reconciliation.overlapCount + ' matching selections overlapped across screenshots. Conflicting quotes are unavailable. Review against the originals before confirming.');
      } else if (reconciliation.needsSeparation) {
        setNotice('These combo screenshots could not be matched safely. Review each capture and upload only one ticket. No selections were removed.');
      } else if (candidate.some((leg, i) => duplicateOf(leg, i, candidate) >= 0)) {
        setNotice('Possible repeated rows detected. Compare each screenshot and remove duplicates yourself; no leg was deleted.');
      } else if (!candidate.length || candidate.every((leg) => leg.player === 'Needs review')) {
        setNotice('No reliable selections found. Compare the screenshot, correct the text, or add each missing leg below.');
      } else {
        setNotice(null);
      }
    } catch (caught) {
      if (signal?.aborted) return;
      setHasParsed(false);
      setError(caught instanceof Error ? caught.message : 'Ticket extraction failed. Paste or edit the text manually.');
    } finally {
      if (!signal?.aborted) setIsReading(false);
    }
  };

  const persistOriginal = async (file: File): Promise<string | undefined> => {
    // Saving is never implicit. Anonymous users may always run OCR locally.
    if (walkthrough || !saveOriginal) return undefined;
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('artifact_type', 'slip_screenshot');
      const response = await fetch('/api/bettor-memory/upload', { method: 'POST', body: form });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(
        response.status === 401 ? 'Sign in to save the original screenshot. Local analysis is still available.'
        : payload.error ?? 'Original image could not be saved.'
      );
      return typeof payload.artifact?.artifact_id === 'string' ? payload.artifact.artifact_id : undefined;
    } catch (caught) {
      setSavingNotice(caught instanceof Error ? caught.message : 'Image saving unavailable. Continuing locally.');
      return undefined;
    }
  };

  const readScreenshots = async (files: File[], newImport = false) => {
    if (!files.length) return;
    if (files.length > MAX_SCREENSHOTS) {
      setError('Choose up to four screenshots for one ticket.');
      return;
    }
    if (files.some((file) => !ACCEPTED_IMAGES.has(file.type) || file.size > MAX_SCREENSHOT_BYTES || file.size === 0)) {
      setError('Choose PNG, JPEG, or WebP images up to 8 MB each. Convert HEIC before uploading.');
      return;
    }
    if (newImport) {
      identityRef.current = { traceId: crypto.randomUUID() };
      savedToPulse.current = false;
    }
    ocrControllerRef.current?.abort();
    filesRef.current = files;
    for (const cachedFile of extractedByFile.current.keys()) {
      if (!files.includes(cachedFile)) extractedByFile.current.delete(cachedFile);
    }
    for (const savedFile of savedByFile.current.keys()) {
      if (!files.includes(savedFile)) savedByFile.current.delete(savedFile);
    }
    const controller = new AbortController();
    ocrControllerRef.current = controller;
    setError(null); setNotice(null); setSavingNotice(null); setIsOcrRunning(true); setCanRetry(false);
    setSlipText(''); setTextByImage([]); setShowText(false);
    setHasParsed(false); setReviewedLegs([]); setParsedCandidate([]); setConfirmedIds([]);
    setTicketStatus('proposed'); setTicketMetadata(null); setSourceArtifactId(undefined); setSourceArtifactIds([]);
    setFailedScreenshots([]); setFailedScreenshotsReviewed(false);
    setObservedSportsbook('Unknown'); setSelectedSportsbook('Unknown');
    setOrigin('screenshot');
    urlsRef.current.forEach((url) => URL.revokeObjectURL?.(url));
    const urls = files.map((file) => typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '');
    urlsRef.current = urls.filter(Boolean);
    setPreviewUrls(urls.filter(Boolean));

    try {
      const { runOcr } = await import('@/src/features/ingest/ocr/ocrClient');
      const parts: Array<{text: string; imageIndex: number}> = [];
      const savedIds: string[] = [];
      const failedIndexes: number[] = [];
      for (const [index, file] of files.entries()) {
        if (controller.signal.aborted) return;
        setOcrProgress('Screenshot ' + (index + 1) + ' of ' + files.length);
        try {
          const extracted = extractedByFile.current.get(file) ?? await runOcr(file, (progress) => {
            if (!controller.signal.aborted) setOcrProgress('Screenshot ' + (index + 1) + '/' + files.length + ': ' + progress);
          }, {
            signal: controller.signal,
            onWorkerChange: (worker) => {
              if (ocrControllerRef.current === controller) ocrWorkerRef.current = worker;
            }
          });
          if (controller.signal.aborted) return;
          extractedByFile.current.set(file, extracted);
          parts.push({ text: extracted, imageIndex: index + 1 });
        } catch {
          if (controller.signal.aborted) return;
          failedIndexes.push(index + 1);
        }
        if (controller.signal.aborted) return;
        const artifactId = savedByFile.current.get(file) ?? await persistOriginal(file);
        if (artifactId && filesRef.current.includes(file)) savedByFile.current.set(file, artifactId);
        if (controller.signal.aborted) return;
        if (artifactId) { savedIds.push(artifactId); setSourceArtifactId(artifactId); }
      }
      if (controller.signal.aborted) return;
      setFailedScreenshots(failedIndexes);
      setCanRetry(failedIndexes.length > 0);
      setFailedScreenshotsReviewed(false);
      setSourceArtifactIds(savedIds);
      if (parts.length === 0) {
        setError('None of the screenshots could be read. Paste ticket text or try a clearer image.');
        return;
      }
      const allText = parts.map((part) => part.text).join('\n');
      setTextByImage(files.map((file) => extractedByFile.current.get(file) ?? ''));
      await parseForReview(allText, 'screenshot', parts, controller.signal);
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(caught instanceof Error ? caught.message : 'Could not read the screenshot. Edit or paste the ticket text.');
      }
    } finally {
      if (ocrControllerRef.current === controller) {
        ocrControllerRef.current = null;
        setIsOcrRunning(false); setOcrProgress(null); ocrWorkerRef.current = null;
      }
    }
  };

  const onFilesChange = (event: ChangeEvent<HTMLInputElement>, replaceIndex?: number) => {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!selected.length) return;
    const files = replaceIndex === undefined
      ? selected
      : filesRef.current.map((file, index) => index === replaceIndex ? selected[0]! : file);
    void readScreenshots(files, replaceIndex === undefined);
  };

  const startNewPaste = () => {
    identityRef.current = { traceId: crypto.randomUUID() };
    savedToPulse.current = false;
    filesRef.current = [];
    extractedByFile.current.clear();
    savedByFile.current.clear();
    urlsRef.current.forEach((url) => URL.revokeObjectURL?.(url));
    urlsRef.current = [];
    setPreviewUrls([]);
    setSlipText(''); setTextByImage([]); setShowText(true);
    setHasParsed(false); setReviewedLegs([]); setParsedCandidate([]); setConfirmedIds([]);
    setOrigin('paste'); setTicketStatus('proposed'); setTicketMetadata(null);
    setObservedSportsbook('Unknown'); setSelectedSportsbook('Unknown');
    setSourceArtifactId(undefined); setSourceArtifactIds([]); setSaveOriginal(false);
    setFailedScreenshots([]); setFailedScreenshotsReviewed(false); setCanRetry(false);
    setError(null); setNotice(null); setSavingNotice(null);
  };

  const onCancelOcr = () => {
    ocrControllerRef.current?.abort();
    void ocrWorkerRef.current?.terminate().catch(() => undefined);
    ocrControllerRef.current = null;
    ocrWorkerRef.current = null;
    setIsOcrRunning(false);
    setIsReading(false);
    setCanRetry(true);
    setOcrProgress(null);
    setError('OCR canceled. Your screenshots remain available for reference; paste the ticket text or try again.');
  };

  const updateLeg = (legId: string, patch: Partial<TrackedTicketLeg>) => {
    setReviewedLegs((current) => current.map((leg) => leg.legId === legId
      ? { ...leg, ...patch, needsReview: false } : leg
    ));
    setConfirmedIds([]);
  };

  const addMissingLeg = () => {
    const id = 'manual-' + crypto.randomUUID();
    setReviewedLegs((current) => [...current, {
      legId: id, league: 'Unknown', player: '', marketType: 'points',
      marketLabel: 'Needs review', threshold: -1, thresholdObserved: false, direction: 'over', directionObserved: false,
      source: 'manual_review', parseConfidence: 'low', needsReview: true
    }]);
    setHasParsed(true);
    setConfirmedIds([]);
  };

  const recognizedLegs = reviewedLegs.filter((leg) => leg.player.trim() && leg.player !== 'Needs review');
  const identifiedLegCount = recognizedLegs.length;
  const completeness = ticketMetadata ? screenshotCoverage(ticketMetadata, identifiedLegCount) : null;
  const unresolvedScreenshots = failedScreenshots.length > 0 && !failedScreenshotsReviewed;
  const isPartial = Boolean(completeness?.incomplete || unresolvedScreenshots || confirmedIds.length !== reviewedLegs.length);
  const correctionCount = reviewedLegs.filter((leg, index) => Boolean(reviewProblem(leg)) || duplicateOf(leg, index, reviewedLegs) >= 0).length;
  const canConfirmTicket = reviewedLegs.length > 0 && correctionCount === 0 && !ticketMetadata?.declaredCountConflict;
  const ticketConfirmed = canConfirmTicket && confirmedIds.length === reviewedLegs.length;
  const describeSelection = (leg: TrackedTicketLeg) => {
    if (leg.unsupportedMarket || leg.marketLabel === 'Needs review') return leg.marketLabel ?? 'Market needs review';
    const market = leg.marketLabel ?? leg.marketType.replace(/_/g, ' ');
    if (leg.marketType === 'moneyline') return market;
    if (leg.directionObserved === false || leg.thresholdObserved === false) return market + ' · line needs review';
    return (leg.ladder ? leg.threshold + '+' : (leg.direction === 'under' ? 'Under ' : 'Over ') + leg.threshold) + ' ' + market.toLowerCase();
  };

  const onAnalyze = (destination: 'pulse' | 'xray' | 'autopsy') => {
    if (destination === 'pulse' && (!ticketConfirmed || isPartial)) {
      setError('Confirm every selection on the complete ticket before saving it to Pulse.');
      return;
    }
    setError(null);
    if (!reviewedLegs.length) {
      setError('No ticket legs to analyze. Add or review a selection.'); return;
    }
    const confirmed = reviewedLegs.filter((leg) => confirmedIds.includes(leg.legId) && !reviewProblem(leg));
    if (confirmed.length === 0) {
      setError(completeness?.note ?? (unresolvedScreenshots
        ? 'Some screenshots could not be read. Compare them and confirm the visible selections for partial research.'
        : 'Review every leg before analysis or confirm at least one selection for Partial Research.'));
      return;
    }
    const analysisMode: TicketAnalysisMode = isPartial
      ? 'incomplete'
      : !ticketMetadata || ticketMetadata.pricingKind !== 'american_odds' ||
        ticketMetadata.screenshotState === 'closed_position' ||
        selectedSportsbook === 'Kalshi' || selectedSportsbook === 'PrizePicks' ||
        confirmed.some((leg) => leg.unsupportedMarket || !leg.odds)
        ? 'research_only'
        : 'full';
    const coverageNote = completeness?.note ?? (unresolvedScreenshots
      ? 'Some screenshots could not be read. Compare the originals for missing selections.'
      : confirmed.length !== reviewedLegs.length
        ? 'Some recognized selections still need confirmation.'
        : undefined);
    const slipId = identityRef.current.slipId ?? crypto.randomUUID();
    const traceId = identityRef.current.traceId ?? nervous.trace_id ?? crypto.randomUUID();
    identityRef.current = { slipId, traceId };
    const timestamp = new Date().toISOString();
    replaceState({
      slip_id: slipId,
      trace_id: traceId,
      legs: confirmed.map((leg) => ({
        id: leg.legId, player: leg.player, marketType: leg.marketType,
        line: leg.unsupportedMarket ? leg.marketLabel ?? 'Review exact contract'
          : leg.marketType === 'moneyline' ? leg.contractSide?.toUpperCase() ?? 'To win'
          : leg.ladder ? String(leg.threshold) + '+'
          : (leg.direction === 'under' ? 'Under ' : 'Over ') + leg.threshold,
        odds: analysisMode === 'full' ? leg.odds : undefined, game: leg.teams ?? leg.gameId
      })),
      ingestion: {
        origin, userTicketStatus: ticketStatus,
        observedSportsbook, userSelectedSportsbook: selectedSportsbook,
        ticketMetadata: ticketMetadata ?? undefined, analysisMode, coverageNote, recognizedLegCount: identifiedLegCount,
        reviewedLegs: reviewedLegs.map((leg) => ({ ...leg, rawText: undefined, rawPlayer: undefined })),
        unreadableScreenshots: unresolvedScreenshots ? failedScreenshots : undefined,
        rawExtractedText: '',
        parsedCandidate: parsedCandidate.map((leg) => ({
          legId: leg.legId, sourceScreenshotIndex: leg.sourceScreenshotIndex, player: leg.player,
          league: leg.league, marketType: leg.marketType,
          threshold: leg.threshold, odds: leg.odds
        })),
        confirmedLegs: confirmed.map((leg) => ({
          legId: leg.legId, sourceScreenshotIndex: leg.sourceScreenshotIndex, league: leg.league, player: leg.player,
          marketType: leg.marketType, threshold: leg.threshold,
          direction: leg.direction, odds: leg.odds, teams: leg.teams ?? leg.gameId,
          marketLabel: leg.marketLabel, unsupportedMarket: leg.unsupportedMarket, ladder: leg.ladder,
          quotedContractPercent: leg.quotedContractPercent, contractSide: leg.contractSide
        })),
        confirmedAt: timestamp, sourceArtifactId, sourceArtifactIds
      }
    });
    // Only a reviewed draft is created. No bet placement, settlement or historical performance record.
    const leagues = new Set(confirmed.map((leg) => leg.league));
    const sport = leagues.size === 1 ? confirmed[0]?.league : nervous.sport;
    if (destination === 'autopsy') {
      router.push(nervous.toHref('/review', { sport, slip_id: slipId, trace_id: traceId, autopsy: '1' }));
      return;
    }
    if (destination === 'pulse') {
      const draft = getState();
      const blocked = reviewedTrackingBlocker(draft, { slip_id: slipId, trace_id: traceId });
      if (blocked) { setError(blocked); return; }
      try {
        const ticket = draftSlipToTrackedTicket({ draft, spine: { ...nervous, mode: 'live' } });
        saveTrackedTicket(ticket);
        savedToPulse.current = true;
        router.push(nervous.toHref('/pulse', { sport, mode: 'live', ticketId: ticket.ticketId, slip_id: slipId, trace_id: traceId }));
      } catch {
        setError('Pulse could not save the ticket on this device. Your review is still available.');
      }
      return;
    }
    router.push(nervous.toHref('/stress-test', { sport, slip_id: slipId, trace_id: traceId }));
  };

  const editedParts = textByImage.flatMap((text, index) => text.trim() ? [{ text, imageIndex: index + 1 }] : []);
  const textToReview = textByImage.length ? editedParts.map((part) => part.text).join('\n') : slipText;
  const preflight = ticketMetadata ? summarizeScreenshotPreflight(ticketMetadata, recognizedLegs) : null;
  return (
    <div className="mx-auto max-w-3xl space-y-4 px-3 py-4 pb-24 sm:px-5 md:py-8">
      <header className="space-y-2">
        <p className="text-xs font-semibold text-cyan-100/70">
          {fromBender ? 'Bender / ResearchBets' : 'ResearchBets'}
        </p>
        <h1 className="text-3xl font-semibold">{forAutopsy ? 'Review an old slip' : 'Upload Your Parlay'}</h1>
        <p className="text-sm text-slate-300">Add screenshots of one ticket. Crop out chats or account details before uploading.</p>
      </header>

      <Surface className="space-y-4">
        <Button className="min-h-12 w-full" intent="primary" onClick={() => uploadInput.current?.click()} disabled={isOcrRunning || isReading}>
          Upload Your Parlay
        </Button>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Button className="min-h-11" intent="secondary" onClick={() => cameraInput.current?.click()} disabled={isOcrRunning || isReading}>
            Take a picture
          </Button>
          <Button className="min-h-11" intent="secondary" aria-expanded={showText} onClick={() => setShowText(!showText)} disabled={isOcrRunning || isReading}>
            {textByImage.length ? 'Edit extracted text' : 'Paste ticket'}
          </Button>
          <Link className="inline-flex min-h-11 items-center justify-center rounded border border-white/20 px-3 py-2 text-sm" href={nervous.toHref('/slip')}>
            Build manually
          </Link>
        </div>
        <input ref={uploadInput} aria-label="Select screenshots" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(event) => onFilesChange(event)} />
        <input ref={cameraInput} aria-label="Take a ticket photo" type="file" accept="image/*" capture="environment" hidden onChange={(event) => onFilesChange(event)} />
        <input ref={replacementInput} aria-label="Select cropped screenshot" type="file" accept="image/png,image/jpeg,image/webp" hidden
          onChange={(event) => onFilesChange(event, replacementIndex.current)} />
        <p className="text-xs text-slate-400">Choose up to four PNG, JPEG or WebP images, up to 8 MB each.</p>
        <details className="text-xs text-slate-300">
          <summary className="min-h-11 cursor-pointer py-3">Screenshot privacy and saving</summary>
          {walkthrough ? <p className="my-2">Use a sample slip. Images and extracted text stay on this device; account saving is off.</p> : <>
          <p className="my-2">Images and ticket text stay on this device during review by default. Opening X-Ray may send reviewed selections for research. Saving originals is optional.</p>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={saveOriginal} onChange={(event) => setSaveOriginal(event.target.checked)} disabled={isOcrRunning || isReading} />
            Save screenshots to my signed-in history
          </label>
          </>}
        </details>
        {previewUrls.length > 0 ? (
          <details className="text-sm">
            <summary className="min-h-11 cursor-pointer py-3">View or replace screenshots ({previewUrls.length})</summary>
            <p className="mb-2 text-xs text-slate-300">In Photos, crop to the ticket to remove chats and other surrounding content. Then replace that screenshot here.</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {previewUrls.map((url, index) => (
                <figure key={url} className="min-w-0 space-y-2">
                  <img src={url} alt={'Screenshot ' + (index + 1)} className="max-h-56 w-full rounded-lg border border-white/15 object-contain" />
                  <Button intent="secondary" className="min-h-11 w-full px-2" disabled={isOcrRunning || isReading} onClick={() => {
                    replacementIndex.current = index;
                    replacementInput.current?.click();
                  }}>Replace image {index + 1}</Button>
                </figure>
              ))}
            </div>
          </details>
        ) : null}
        {savingNotice ? <p className="text-sm text-amber-100" role="status">{savingNotice}</p> : null}
        {ocrProgress ? <p className="text-sm text-slate-300" role="status">{ocrProgress}</p> : null}
        {isOcrRunning ? <Button intent="secondary" onClick={onCancelOcr}>Cancel OCR</Button> : null}
        {canRetry && !isOcrRunning ? (
          <Button intent="secondary" disabled={isReading} onClick={() => { void readScreenshots(filesRef.current); }}>Retry OCR</Button>
        ) : null}
        {(hasParsed || textByImage.length > 0 || filesRef.current.length > 0) ? (
          <Button intent="secondary" disabled={isOcrRunning || isReading} onClick={startNewPaste}>Paste a different ticket</Button>
        ) : null}
        {showText ? (
          <div className="space-y-2">
            {(textByImage.length ? textByImage : [slipText]).map((value, index) => (
              <label key={index} className="block text-sm font-semibold">
                {textByImage.length ? 'Text from screenshot ' + (index + 1) : 'Paste ticket text'}
                <textarea
                  rows={4} maxLength={20_000}
                  className="mt-1 w-full min-w-0 rounded-lg border border-white/20 bg-slate-950 p-3 text-base text-slate-100"
                  placeholder="Paste each leg on a new line"
                  value={value}
                  onChange={(event) => {
                    const text = event.target.value;
                    if (textByImage.length) setTextByImage((current) => current.map((entry, i) => i === index ? text : entry));
                    else {
                      // Once a pasted ticket is saved, replacing its source
                      // text starts a separate import. Row edits still amend it.
                      if (savedToPulse.current) {
                        startNewPaste();
                      }
                      setSlipText(text);
                    }
                    setHasParsed(false); setConfirmedIds([]); setReviewedLegs([]);
                  }}
                />
              </label>
            ))}
            <Button intent="secondary" disabled={isOcrRunning || isReading || !textToReview.trim()} onClick={() => {
              void parseForReview(textToReview, textByImage.length ? 'screenshot' : 'paste', editedParts);
            }}>{isReading ? 'Reading ticket…' : 'Review extracted ticket'}</Button>
          </div>
        ) : null}
        {error && !hasParsed ? <p className="rounded-lg border border-rose-400/40 bg-rose-950/20 p-3 text-sm text-rose-200" role="alert">{error}</p> : null}
      </Surface>

      {hasParsed ? (
        <div ref={reviewSectionRef} className="scroll-mt-4">
        <Surface className="space-y-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-cyan-200">Step 2 · Review</p>
            <h2 className="text-xl font-semibold">Your Ticket · {reviewedLegs.length} legs</h2>
            <p className="mt-1 text-sm text-slate-300">Compare this list with your screenshot. Edit only what needs fixing, then confirm your ticket.</p>
            <p className="mt-2 text-xs text-cyan-100">{correctionCount ? correctionCount + ' selection(s) need attention' : 'All selections have readable fields'} · {confirmedIds.length} confirmed</p>
            {notice ? <p className="mt-2 text-sm text-slate-300" role="status">{notice}</p> : null}
          </div>
          {ticketMetadata ? (
            <details className="space-y-2 rounded-lg border border-white/20 bg-white/[0.04] p-3" open={Boolean(completeness?.incomplete || preflight && recognizedLegs.some(leg => leg.unsupportedMarket))}>
              <summary className="cursor-pointer text-sm font-medium">Ticket details &amp; source warnings</summary>
              {preflight ? (
                <div className="space-y-1 border-b border-white/10 pb-3">
                  <h3 className="text-sm font-semibold">{preflight.title}</h3>
                  <p className="text-xs text-slate-300">{preflight.read}</p>
                  <p className="text-xs text-amber-100"><strong>Primary pressure:</strong> {preflight.primaryPressure}</p>
                  <p className="text-xs text-slate-200"><strong>Suggested next action:</strong> {preflight.nextAction}</p>
                </div>
              ) : null}
              <h3 className="text-sm font-semibold">Ticket structure</h3>
              <p className="text-xs text-slate-300">
                Detected format: {ticketMetadata.format.replace(/_/g, ' ')} ·
                Quoting: {ticketMetadata.pricingKind.replace(/_/g, ' ')}
              </p>
              <p className="text-xs text-slate-300">
                Declared selections: {ticketMetadata.declaredLegCount ?? 'Unknown'} ·
                Recognized selections: {recognizedLegs.length}
              </p>
              {ticketMetadata.cost != null ? <p className="text-xs text-slate-300">Screenshot cost: ${ticketMetadata.cost.toFixed(2)} (historical observation)</p> : null}
              {ticketMetadata.statedMaxPayout != null ? <p className="text-xs text-slate-300">Screenshot stated maximum payout: ${ticketMetadata.statedMaxPayout.toFixed(2)} (not independently verified)</p> : null}
              {ticketMetadata.officialCombinedAmericanOdds ? <p className="text-xs text-slate-300">Screenshot SGP+ combined price: {ticketMetadata.officialCombinedAmericanOdds} (not a per-leg price)</p> : null}
              {ticketMetadata.statedMultiplier != null ? <p className="text-xs text-slate-300">Screenshot displayed multiplier: {ticketMetadata.statedMultiplier}× (terms unverified)</p> : null}
              {ticketMetadata.displayedPotentialReturn != null ? (
                <p className="text-xs text-slate-300">Displayed potential return {'$' + ticketMetadata.displayedPotentialReturn.toFixed(2)}. Final result unavailable.</p>
              ) : null}
              {ticketMetadata.closedPositionObservations?.length ? (
                <ul className="space-y-1 text-xs text-slate-300" aria-label="Displayed closed positions">
                  {ticketMetadata.closedPositionObservations.map((position, index) => (
                    <li key={index}>
                      {position.declaredLegCount}-market closed position · {position.displayedAmount == null ? 'Amount unavailable' : '$' + position.displayedAmount.toFixed(2)} · Settlement unverified
                    </li>
                  ))}
                </ul>
              ) : null}
              {ticketMetadata.warnings.map((warning, index) => (
                <p key={index} className="text-xs text-amber-100">{warning}</p>
              ))}
              {ticketMetadata.pricingKind !== 'american_odds' || ticketMetadata.format === 'unknown' ? (
                <p className="text-xs text-amber-200">Research-Only X-Ray: specialized ticket pricing and conventional X-Ray calculations are not enabled for this format.</p>
              ) : null}
            </details>
          ) : null}
          <details className="space-y-2 rounded-lg border border-white/15 p-3">
            <summary className="cursor-pointer text-sm font-medium">Ticket information · {selectedSportsbook} · {ticketStatus}</summary>
          <label htmlFor="rb-sportsbook" className="block text-sm">
            Sportsbook (OCR suggestion: {observedSportsbook}, not verified)
          </label>
          <select id="rb-sportsbook" className="w-full rounded-lg border border-white/20 bg-slate-900 p-3 text-sm"
            value={selectedSportsbook} onChange={(event) => { setSelectedSportsbook(event.target.value); setConfirmedIds([]); }}>
            {SPORTSBOOKS.map((book) => <option key={book} value={book}>{book}</option>)}
          </select>
          <label htmlFor="rb-ticket-status" className="block text-sm">
            What is the ticket status? (your confirmation)
          </label>
          <select id="rb-ticket-status" value={ticketStatus} onChange={(event) => { setTicketStatus(event.target.value as TicketStatus); setConfirmedIds([]); }}
            className="w-full rounded-lg border border-white/20 bg-slate-900 p-3 text-sm">
            <option value="proposed">Potential ticket · not placed</option>
            <option value="placed">Placed · outcome not verified</option>
            <option value="live">In progress · outcome not verified</option>
            <option value="settled">Settled · outcome needs review</option>
            <option value="unknown">Status unknown</option>
          </select>
          </details>
          <div className="space-y-2" aria-label="Extracted selections">
          {reviewedLegs.map((leg, index) => {
            const problem = reviewProblem(leg);
            const duplicateIndex = duplicateOf(leg, index, reviewedLegs);
            const checked = confirmedIds.includes(leg.legId);
            return (
              <section key={leg.legId} className="min-w-0 space-y-2 rounded-xl border border-white/15 bg-white/[0.035] p-3" aria-label={'Leg ' + (index + 1)}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="break-words text-sm font-semibold">{index + 1}. {leg.player || 'Missing player'}</h3>
                    <p className="mt-1 text-sm text-cyan-100">{describeSelection(leg)}</p>
                    <p className="mt-1 text-xs text-slate-400">{leg.league} · {leg.odds || 'Odds unknown'}{checked ? ' · Confirmed' : ''}</p>
                  </div>
                  <span className={'shrink-0 text-xs ' + (problem || duplicateIndex >= 0 ? 'text-amber-200' : 'text-emerald-300')}>{problem || duplicateIndex >= 0 ? 'Review' : 'Readable'}</span>
                </div>
                {problem ? <p className="text-xs text-amber-200" role="status">{problem}</p> : null}
                {duplicateIndex >= 0 ? <p role="status" className="text-xs text-amber-200">Possible duplicate of leg {duplicateIndex + 1}. Compare the screenshot before keeping both.</p> : null}
                <details className="space-y-3" open={Boolean(problem || duplicateIndex >= 0)}>
                  <summary className="cursor-pointer text-sm font-medium text-slate-300">Edit selection {index + 1}</summary>
                <div className="flex justify-end">
                  <button type="button" className="min-h-11 px-2 text-xs text-rose-200" onClick={() => {
                    setReviewedLegs((current) => current.filter((item) => item.legId !== leg.legId));
                    setConfirmedIds([]);
                  }}>Remove row</button>
                </div>
                {leg.sourceScreenshotIndex ? <p className="text-xs text-slate-300">Source: screenshot {leg.sourceScreenshotIndex}</p> : null}
                {leg.rawText ? <p className="break-words rounded bg-slate-900 p-2 text-xs text-slate-400">Source text: {leg.rawText}</p> : <p className="text-xs text-slate-400">{leg.source === 'manual_review' ? 'Manually added leg' : 'Source text is not saved with the draft.'}</p>}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs">Player / team
                    <input className="mt-1 w-full min-w-0 rounded-lg border border-white/20 bg-slate-950 p-3 text-base"
                      value={leg.player} onChange={(event) => updateLeg(leg.legId, { player: event.target.value })} />
                  </label>
                  <label className="block text-xs">League
                    <select className="mt-1 w-full rounded-lg border border-white/20 bg-slate-950 p-3 text-base" value={LEAGUES.includes(leg.league as typeof LEAGUES[number]) ? leg.league : 'Unknown'}
                      onChange={(event) => updateLeg(leg.legId, { league: event.target.value })}>
                      {LEAGUES.map((league) => <option key={league} value={league}>{league}</option>)}
                    </select>
                  </label>
                  {leg.unsupportedMarket && leg.marketLabel !== 'Needs review' ? (
                    <div className="text-xs text-slate-300">Contract market<p className="mt-1 break-words text-sm text-slate-100">{leg.marketLabel}</p></div>
                  ) : <label className="block text-xs">Market
                    <select className="mt-1 w-full rounded-lg border border-white/20 bg-slate-950 p-3 text-base"
                      value={leg.marketLabel === 'Needs review' ? '' : leg.marketType}
                      onChange={(event) => updateLeg(leg.legId, { marketType: event.target.value as MarketType, marketLabel: event.target.value.replace(/_/g, ' '), unsupportedMarket: undefined })}>
                      <option value="" disabled>Choose a market</option>
                      {SUPPORTED_MARKET_TYPES.map((market) => <option key={market} value={market}>{market.replace(/_/g, ' ')}</option>)}
                    </select>
                  </label>}
                  <label className="block text-xs">Event / matchup (if known)
                    <input className="mt-1 w-full min-w-0 rounded-lg border border-white/20 bg-slate-950 p-3 text-base" value={leg.teams ?? ''}
                      onChange={(event) => updateLeg(leg.legId, { teams: event.target.value, gameId: undefined })} placeholder="Unknown" />
                  </label>
                  {!leg.unsupportedMarket && leg.marketType !== 'moneyline' ? <>
                  <label className="block text-xs">Direction
                    <select className="mt-1 w-full rounded-lg border border-white/20 bg-slate-950 p-3 text-base" value={leg.directionObserved === false ? '' : leg.direction}
                      onChange={(event) => updateLeg(leg.legId, { direction: event.target.value as 'over' | 'under', directionObserved: true })}>
                      <option value="" disabled>Choose direction</option>
                      <option value="over">Over / at least</option><option value="under">Under</option>
                    </select>
                  </label>
                  <label className="block text-xs">Threshold
                    <input type="number" min="0" step="any" className="mt-1 w-full min-w-0 rounded-lg border border-white/20 bg-slate-950 p-3 text-base"
                      value={leg.thresholdObserved === false || leg.threshold < 0 ? '' : leg.threshold}
                      onChange={(event) => updateLeg(leg.legId, { threshold: event.target.value === '' ? -1 : Number(event.target.value), thresholdObserved: event.target.value !== '' })} />
                  </label>
                  </> : null}
                  {!leg.unsupportedMarket && (!ticketMetadata || ticketMetadata.pricingKind === 'american_odds') ? <label className="block text-xs">American odds (optional / unknown)
                    <input className="mt-1 w-full min-w-0 rounded-lg border border-white/20 bg-slate-950 p-3 text-base"
                      placeholder="Unknown" inputMode="numeric" value={leg.odds ?? ''}
                      onChange={(event) => updateLeg(leg.legId, { odds: event.target.value })} />
                  </label> : null}
                </div>
                {leg.quotedContractPercent != null ? (
                  <p className="text-xs text-amber-100">Screenshot contract quote: {leg.quotedContractPercent}% · not American odds or a calibrated win probability</p>
                ) : null}
                {leg.contractSide ? <p className="text-xs text-slate-300">Contract side: {leg.contractSide.toUpperCase()}</p> : null}
                <p className="text-xs text-slate-400">Source: {leg.source} · Parser confidence: {leg.parseConfidence}. Odds are from the screenshot, not current verified prices.</p>
                {leg.unsupportedMarket && !problem ? <p className="text-xs text-amber-200">Confirm the displayed contract wording. Research will flag the unsupported terms.</p> : null}
                <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={checked} disabled={Boolean(problem)} onChange={(event) => setConfirmedIds((current) => event.target.checked
                    ? [...current.filter((id) => id !== leg.legId), leg.legId]
                    : current.filter((id) => id !== leg.legId))} />
                  Confirm leg {index + 1} against original
                </label>
                </details>
              </section>
            );
          })}
          </div>
          <Button intent="secondary" onClick={addMissingLeg}>+ Add missing leg</Button>
          {failedScreenshots.length > 0 ? (
            <div className="space-y-2 rounded-lg border border-amber-400/40 bg-amber-950/20 p-3">
              <p className="text-sm text-amber-100" role="alert">
                Could not read screenshot {failedScreenshots.join(', ')}. The ticket may be incomplete.
                Compare the originals and add or correct any missing selections.
              </p>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={failedScreenshotsReviewed}
                  onChange={(event) => setFailedScreenshotsReviewed(event.target.checked)} />
                I reviewed the unreadable screenshot(s) and added any missing legs.
              </label>
            </div>
          ) : null}
          <label className="flex min-h-12 items-center gap-3 rounded-xl border border-cyan-300/30 bg-cyan-400/5 p-3 text-sm font-medium">
            <input type="checkbox" checked={ticketConfirmed} disabled={!canConfirmTicket} onChange={(event) => setConfirmedIds(event.target.checked ? reviewedLegs.map(leg => leg.legId) : [])} />
            I checked all {reviewedLegs.length} selections against my screenshot.
          </label>
          {!canConfirmTicket ? <p className="text-xs text-amber-200">{ticketMetadata?.declaredCountConflict
            ? 'Confirm one ticket at a time. Individual readable selections can still be reviewed separately.'
            : 'Resolve flagged selections first, or confirm individual readable selections under Edit for partial research.'}</p> : null}
          <p className="text-xs text-slate-400">{confirmedIds.length} of {reviewedLegs.length} legs confirmed. Missing prices remain unknown; no payout is inferred.</p>
          {error ? <p className="rounded-lg border border-rose-400/40 bg-rose-950/20 p-3 text-sm text-rose-200" role="alert">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            {!forAutopsy ? <Button intent="primary" onClick={() => onAnalyze('pulse')} disabled={!ticketConfirmed || isPartial || isReading || isOcrRunning}>Open Pulse</Button> : null}
            <Button intent={forAutopsy ? 'primary' : 'secondary'} onClick={() => onAnalyze('autopsy')} disabled={confirmedIds.length === 0 || isReading || isOcrRunning}>Open Ticket Autopsy</Button>
            <Button intent="secondary" onClick={() => onAnalyze('xray')} disabled={isReading || isOcrRunning}>{confirmedIds.length > 0 && isPartial ? 'Open Partial Research' : 'Analyze My Ticket'}</Button>
          </div>
          <p className="text-xs text-slate-400">Pulse saves reviewed selections on this device. It does not place or verify a wager. Open X-Ray for deeper research.</p>
        </Surface>
        </div>
      ) : null}

      <section className="rounded-xl border border-white/15 bg-white/5 p-3">
        <p className="text-xs text-slate-300">Other ways to research</p>
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          <Link className="inline-flex min-h-11 items-center rounded border border-white/20 px-3 py-2" href={appendQuery(nervous.toHref('/today'), { tab: 'board' })}>Discover + Build</Link>
          <Link className="inline-flex min-h-11 items-center rounded border border-white/20 px-3 py-2" href={appendQuery(nervous.toHref('/history'), {})}>Reviewed history</Link>
        </div>
      </section>
    </div>
  );
}
