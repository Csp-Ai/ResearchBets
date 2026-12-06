# Evidence Layer + Research Snapshot

ResearchBets now uses a receipts-first contract so every insight is traceable and explainable:

- **claim**: a concrete statement about the market/matchup
- **evidence**: timestamped receipts from providers
- **confidence**: deterministic score from explicit signals

## Contracts

Defined in `src/core/evidence/evidenceSchema.ts` and validated with Zod in `src/core/evidence/validators.ts`.

- `EvidenceItem`
  - source metadata (`sourceType`, `sourceName`, optional URL)
  - timing (`retrievedAt`, optional `observedAt`)
  - excerpt + optional raw payload
  - optional reliability and tags
- `Claim`
  - statement text
  - confidence (0 to 1)
  - rationale
  - evidence IDs backing that claim
- `ResearchReport`
  - report + runtime metadata (`reportId`, `runId`, `traceId`, `createdAt`)
  - subject key
  - claims + evidence arrays
  - summary, risks, assumptions

## Research Snapshot Flow

Entry point: `src/flows/researchSnapshot/buildResearchSnapshot.ts`

1. Fetches providers in parallel through the `SourceProvider` interface.
2. Normalizes and deduplicates evidence by `sourceType + contentExcerpt hash`.
3. Produces rule-based claims (line movement, injury impact, pace/efficiency mismatch).
4. Computes per-claim confidence with deterministic heuristics.
5. Assembles a `ResearchReport` containing runtime IDs (`runId`, `traceId`) for traceability.

Agent wrapper: `src/agents/researchSnapshot/ResearchSnapshotAgent.ts`.

## Confidence Weights

Defined in `src/core/evidence/confidence.ts`.

- `evidenceWeight = 0.2`
- `reliabilityWeight = 0.3`
- `recencyWeight = 0.2`
- `agreementWeight = 0.2`
- `consistencyWeight = 0.1`

Inputs:
- evidence count
- average source reliability
- recency in hours
- agreement score
- model self-consistency

Output is clamped to `[0, 1]` and rounded deterministically.

## Provider Interface and Extensibility

Interface in `src/core/sources/types.ts`:

- `id`
- `sourceType`
- `reliabilityDefault`
- `fetch(subject, options) => Promise<EvidenceItem[]>`

Current mock providers:
- `MockOddsProvider`
- `MockInjuryProvider`
- `MockStatsProvider`

To add a real provider later, implement `SourceProvider` and inject it into `buildResearchSnapshot` without changing report/claim logic.

## Persistence

- Interface: `src/core/persistence/reportStore.ts`
- Local: `MemoryReportStore`
- Supabase scaffold: `SupabaseReportStore` (env-gated, no required live creds)

## Why this differentiates ResearchBets

Sportsbooks optimize for execution and promotions; prediction markets optimize for price discovery and liquidity. ResearchBets now optimizes for **transparent reasoning**:

- every claim maps to explicit receipts
- every report is runtime-traceable via `runId/traceId`
- confidence is explainable, inspectable, and testable
- provider adapters are swappable without rewriting core research logic

## Bender v2.1 reviewed Ticket X-Ray coverage

The existing rate-limited `POST /api/run/ticket-evidence` still owns ResearchBets acquisition and normalized per-leg data. Its additive `sourceBrief` uses Bender's deterministic evidence reasoning on the already-built version-1 `ticket_context` envelope. It does not cause another request to a provider or a model and does not include raw OCR, original screenshots, user identifiers, ticket prices or provider free text in the brief. The UI keeps source coverage separate from user-confirmed selections and shows missing context without implying a negative injury report, a verified line, or a probability. Per-selection details show source dates and the size and date span of available game logs.

The runtime artifact at `src/core/evidence/generated/bender-evidence-reasoning.cjs` is a byte-for-byte, dependency-free copy of [Bender's canonical rules](https://github.com/Csp-Ai/Bender/blob/0e42d5e139f827ad519f092ab8f19c4c7f27fe0a/site/lib/evidence-reasoning.js). SHA-256: `18fe7305dbaca0881f7ce03a24563d109373ed6b9c4630daffc06347437ead69`. It runs only on the ResearchBets server. Do not edit it here: make a reviewed change in Bender first, export the exact file with `git show <pinned-commit>:site/lib/evidence-reasoning.js`, and update the pinned integrity test and this record together. This keeps both repositories on one authored rule set, without adding remote script execution, production cross-origin calls or a package dependency.

Run `npx vitest run app/api/run/ticket-evidence/__tests__/route.test.ts src/core/evidence/__tests__/benderSharedArtifact.test.ts tests/reviewed-xray-source-coverage.test.tsx` for the route, artifact and reviewed UI fixtures. Verify the real mobile workflow and source coverage on a paired protected preview before changing any serving alias. Browser fixtures do not establish Safari acceptance, live provider coverage, or verified historical hit rates.
