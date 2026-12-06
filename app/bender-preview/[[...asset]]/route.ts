import snapshot from '@/src/preview/bender-walkthrough.json';
import { isWalkthroughDeployment } from '@/src/preview/walkthrough-gate';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const contentTypes: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
};

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

export async function GET(_: Request, { params }: { params: Promise<{ asset?: string[] }> }) {
  if (!isWalkthroughDeployment({ VERCEL_ENV: process.env.VERCEL_ENV, VERCEL_GIT_COMMIT_REF: process.env.VERCEL_GIT_COMMIT_REF })) {
    return new Response('Not found', { status: 404, headers });
  }
  const asset = (await params).asset?.join('/') || 'index.html';
  if (asset.startsWith('data/')) {
    return Response.json({ available: false, reason: 'live_feeds_disabled_in_walkthrough' }, { status: 503, headers });
  }
  if (asset === 'source.json') {
    return Response.json({ benderCommit: snapshot.commit, scope: 'walkthrough_only', liveFeeds: false }, { headers });
  }
  const key = asset as keyof typeof snapshot.assets;
  if (!Object.hasOwn(snapshot.assets, key)) return new Response('Not found', { status: 404, headers });
  const type = contentTypes[key.split('.').at(-1)!];
  if (!type) return new Response('Not found', { status: 404, headers });
  return new Response(snapshot.assets[key], { headers: { ...headers, 'Content-Type': type } });
}

export async function POST() {
  if (!isWalkthroughDeployment({ VERCEL_ENV: process.env.VERCEL_ENV, VERCEL_GIT_COMMIT_REF: process.env.VERCEL_GIT_COMMIT_REF })) {
    return new Response('Not found', { status: 404, headers });
  }
  return Response.json({ available: false, reason: 'writes_disabled_in_walkthrough' }, { status: 503, headers });
}
