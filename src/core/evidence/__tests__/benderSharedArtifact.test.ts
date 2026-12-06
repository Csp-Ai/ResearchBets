import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('uses the exact reviewed Bender evidence artifact, not a fork of its rules', () => {
  // Bender 0e42d5e139f827ad519f092ab8f19c4c7f27fe0a:site/lib/evidence-reasoning.js
  const bytes = readFileSync(new URL('../generated/bender-evidence-reasoning.cjs', import.meta.url));
  expect(createHash('sha256').update(bytes).digest('hex'))
    .toBe('18fe7305dbaca0881f7ce03a24563d109373ed6b9c4630daffc06347437ead69');
});
