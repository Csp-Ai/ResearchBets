import { CanonicalLanding as CanonicalLandingImpl } from '@/app/_components/CanonicalLanding';

type SearchParams = Record<string, string | string[] | undefined>;

function CanonicalLanding({ searchParams }: { searchParams?: SearchParams }) {
  return <CanonicalLandingImpl searchParams={searchParams} />;
}

export default async function HomePage(
  props: {
    searchParams?: Promise<SearchParams>;
  }
) {
  const searchParams = await props.searchParams;
  return <CanonicalLanding searchParams={searchParams} />;
}
