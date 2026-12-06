import { useState } from 'react';
import { NflPilotProgress } from './NflPilotProgress';
import { describeReviewedFollow } from '@/src/core/live/reviewedTicketFollow';
import type { TrackedTicket } from '@/src/core/track/types';

const labels = {
  unknown: 'Unknown', not_started: 'Not started', active: 'Live',
  final_awaiting_grade: 'Final, not graded', won: 'Verified won',
  lost: 'Verified lost', void: 'Verified void',
};

function legDescription(leg: TrackedTicket['legs'][number]) {
  const market = leg.marketLabel ?? leg.marketType.replace(/_/g, ' ');
  if (leg.marketType === 'moneyline' || leg.unsupportedMarket) return market;
  return market + ' · ' + (leg.ladder ? leg.threshold + '+' : (leg.direction === 'under' ? 'Under ' : 'Over ') + leg.threshold);
}

export function ReviewedTicketFollow({ tickets, requestedTicketId }: {
  tickets: TrackedTicket[];
  requestedTicketId?: string;
}) {
  const [visibleLimit, setVisibleLimit] = useState(5);
  const requested = tickets.find((ticket) => ticket.ticketId === requestedTicketId);
  const ordered = requested ? [requested, ...tickets.filter((ticket) => ticket !== requested)] : tickets;
  if (!tickets.length) return null;
  return (
    <section aria-label="Reviewed ticket tracking" className="mt-3 space-y-3">
      {ordered.slice(0, visibleLimit).map((ticket) => {
        // The existing NFL progress feed does not attest to imported market
        // identity or official grade. Do not promote its heuristics to evidence.
        const follow = describeReviewedFollow(ticket);
        return (
          <article className="row-shell space-y-2" key={ticket.ticketId}>
            <h3 className="text-sm font-semibold">
              {ticket === requested ? 'Selected reviewed ticket' : 'Reviewed ticket ' + (tickets.indexOf(ticket) + 1)}
            </h3>
            <p className="text-sm font-semibold text-amber-100">{follow.headline === 'Ticket status unknown' ? 'Ticket settlement unknown' : follow.headline}</p>
            <p className="text-xs text-slate-300">Saved in this browser. Supported NFL legs can check player progress below. A game stat is not a sportsbook grade.</p>
            <ol className="space-y-1 text-xs">
              {follow.legs.map(({ leg, state, source, observedAt }) => (
                <li className="flex flex-wrap justify-between gap-1 rounded border border-white/10 p-2" key={leg.legId}>
                  <span>{leg.player} · {legDescription(leg)}</span>
                  <span className="font-semibold text-slate-200">{labels[state]}</span>
                  {source && observedAt ? <span className="w-full text-slate-400">Source: {source} · {new Date(observedAt).toLocaleString()}</span> : null}
                <NflPilotProgress leg={leg} />
                </li>
              ))}
            </ol>
          </article>
        );
      })}
      {visibleLimit < ordered.length ? (
        <button type="button" className="min-h-11 rounded border border-white/20 px-3 text-sm"
          onClick={() => setVisibleLimit((limit) => limit + 5)}>Show more saved tickets</button>
      ) : null}
    </section>
  );
}
