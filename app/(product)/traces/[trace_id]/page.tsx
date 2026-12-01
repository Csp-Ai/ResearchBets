import { Suspense } from 'react';
import { notFound } from 'next/navigation';

import TraceDetailPageClient from './TraceDetailPageClient';

export default async function TraceDetailPage(props: { params: Promise<{ trace_id: string }> }) {
  const params = await props.params;
  if (process.env.NODE_ENV !== 'development') return notFound();

  return (
    <Suspense fallback={<div className="p-6 text-sm opacity-70">Loading…</div>}>
      <TraceDetailPageClient params={params} />
    </Suspense>
  );
}
