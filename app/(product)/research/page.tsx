import { redirect } from 'next/navigation';

import { buildRedirectWithQuery } from '@/src/core/routing/preserveQueryRedirect';

export default async function ResearchAliasPage(
  props: {
    searchParams?: Promise<Record<string, string | string[] | undefined>>;
  }
) {
  const searchParams = await props.searchParams;
  redirect(buildRedirectWithQuery('/stress-test', searchParams));
}
