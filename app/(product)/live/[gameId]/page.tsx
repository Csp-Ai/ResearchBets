import { LiveGameDetailClient } from '@/src/components/live/LiveGameDetailClient';

export default async function LiveGamePage(
  props: {
    params: Promise<{ gameId: string }>;
    searchParams?: Promise<{ sport?: string; trace_id?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  return (
    <LiveGameDetailClient
      gameId={params.gameId}
      sport={searchParams?.sport ?? 'NFL'}
      initialTraceId={searchParams?.trace_id}
    />
  );
}
