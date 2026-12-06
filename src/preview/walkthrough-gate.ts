export const WALKTHROUGH_BRANCH = 'v21/protected-bender-walkthrough';
export const WALKTHROUGH_HOME = '/research-bets/bender-preview';

export function isWalkthroughDeployment(env: {
  VERCEL_ENV?: string;
  VERCEL_GIT_COMMIT_REF?: string;
}) {
  return env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === WALKTHROUGH_BRANCH;
}
