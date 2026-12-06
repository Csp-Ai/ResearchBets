type Fact = { text: string; source: string; retrievedAt: string | null };
type Gap = { code: string; text: string };
type Result = {
  status: 'observed' | 'unreviewed' | 'unavailable';
  facts: Fact[];
  gaps: Gap[];
  method: 'deterministic-v1';
  probability: null;
};
declare const engine: { reason(evidence: unknown, now?: number): Result };
export = engine;
