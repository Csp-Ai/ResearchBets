'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useNervousSystem } from '@/src/components/nervous/NervousSystemContext';
import type { DraftSlipIngestion } from '@/src/core/slips/draftSlipStore';
import { draftSlipToTrackedTicket, reviewedTrackingBlocker } from '@/src/core/track/fromDraftSlip';
import { saveTrackedTicket } from '@/src/core/track/store';
import { useDraftSlip } from '@/src/hooks/useDraftSlip';

const requestedIdentity = () => {
  const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  return {slip_id: params.get('slip_id'), trace_id: params.get('trace_id')};
};

export function TicketPulseLaunch({reviewed}: {reviewed?: DraftSlipIngestion} = {}) {
  const router = useRouter();
  const nervous = useNervousSystem();
  const { draft, isHydrated, getState } = useDraftSlip();
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  if (!isHydrated || draft.legs.length === 0) return null;

  const blocked = reviewed ? reviewedTrackingBlocker(draft, requestedIdentity(), reviewed) : null;

  const openPulse = () => {
    setStatus('saving');
    try {
      const current = reviewed ? getState() : draft;
      if (reviewed && reviewedTrackingBlocker(current, requestedIdentity(), reviewed)) {
        setStatus('error');
        return;
      }
      const mode = 'live';
      const ticket = draftSlipToTrackedTicket({draft: current, spine: {...nervous, mode}});

      saveTrackedTicket(ticket);
      setStatus('saved');
      router.push(nervous.toHref('/pulse', { mode, ticketId: ticket.ticketId, slip_id: ticket.slip_id, trace_id: ticket.trace_id }));
    } catch {
      setStatus('error');
    }
  };

  return (
    <section className="relative overflow-hidden rounded-[26px] border border-white/[0.07] bg-[linear-gradient(135deg,rgba(7,13,21,.94),rgba(3,7,12,.98))] p-4 sm:p-5">
      <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-emerald-300/[0.06] blur-[90px]" />
      <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-[9px] font-semibold uppercase tracking-[0.17em] text-emerald-100/60">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-300 opacity-45" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-300" />
            </span>
            Next stage · Ticket Pulse
          </div>
          <h2 className="mt-2 text-[22px] font-semibold tracking-[-0.04em] text-slate-100">
            {reviewed ? 'Keep this reviewed ticket in Pulse.' : 'Carry this X-Ray into live tracking.'}
          </h2>
          <p className="mt-1 max-w-2xl text-[11px] leading-5 text-slate-500">
            {reviewed
              ? 'Saves the confirmed selections on this device. This does not verify placement, current progress, or settlement.'
              : 'Keep a local record and check independent progress where supported. No reported progress is not evidence of a loss.'}
          </p>
        </div>

        <button
          type="button"
          onClick={openPulse}
          disabled={Boolean(blocked) || status === 'saving' || status === 'saved'}
          className="shrink-0 rounded-xl bg-gradient-to-r from-emerald-100 to-white px-4 py-3 text-[11px] font-bold text-[#071015] disabled:opacity-50"
        >
          {status === 'saving' ? 'Saving ticket…' : status === 'saved' ? 'Opening Pulse…' : reviewed ? 'Save to Pulse' : 'Track live →'}
        </button>
      </div>

      {blocked ? <p className="relative mt-3 text-sm text-amber-100">{blocked}</p> : null}
      {status === 'error' ? (
        <p className="relative mt-3 text-[10px] text-rose-200/80">
          Ticket not saved. Reopen the reviewed ticket or check this device’s storage. The X-Ray is unchanged.
        </p>
      ) : null}
    </section>
  );
}
