import { afterEach, describe, expect, it, vi } from 'vitest';
import snapshot from './bender-walkthrough.json';
import { isWalkthroughDeployment, WALKTHROUGH_BRANCH } from './walkthrough-gate';
import { GET, POST } from '@/app/bender-preview/[[...asset]]/route';

afterEach(() => vi.unstubAllEnvs());

function read(asset?: string[]) {
  return GET(new Request('https://preview.example/research-bets/bender-preview'), { params: Promise.resolve({ asset }) });
}

describe('one-origin Bender walkthrough', () => {
  it('fails closed in production and on other branches, including writes', async () => {
    for (const [env, branch] of [['production', WALKTHROUGH_BRANCH], ['preview', 'main'], ['', WALKTHROUGH_BRANCH]]) {
      vi.stubEnv('VERCEL_ENV', env);
      vi.stubEnv('VERCEL_GIT_COMMIT_REF', branch);
      expect(isWalkthroughDeployment({ VERCEL_ENV: env, VERCEL_GIT_COMMIT_REF: branch })).toBe(false);
      expect((await read()).status).toBe(404);
      expect((await POST()).status).toBe(404);
    }
  });

  it('serves pinned assets but blocks writes, live feeds and unlisted files', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    vi.stubEnv('VERCEL_GIT_COMMIT_REF', WALKTHROUGH_BRANCH);
    const response = await read();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).toContain('Private walkthrough');
    expect(await (await read(['source.json'])).json()).toEqual({
      benderCommit: snapshot.commit, scope: 'walkthrough_only', liveFeeds: false,
    });
    expect((await read(['data', 'candles'])).status).toBe(503);
    expect((await POST()).status).toBe(503);
    expect((await read(['constructor'])).status).toBe(404);
    expect((await read(['not-a-pinned-file.html'])).status).toBe(404);
  });

  it('keeps only recorded parent assets and remaps data requests to the offline lane', () => {
    expect(snapshot.commit).toMatch(/^[a-f0-9]{40}$/);
    expect(Object.keys(snapshot.assets)).toEqual(Object.keys(snapshot.sourceHashes));
    expect(snapshot.assets['app.js']).toContain('/research-bets/bender-preview/data/candles');
    expect(snapshot.assets['intelligence.js']).toContain('/research-bets/bender-preview/data/sports-slate');
    expect(snapshot.assets['markets.html']).toContain('LIVE FEED OFF');
  });
});
