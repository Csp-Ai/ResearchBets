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

## Reviewed screenshots into Pulse

The follow-on candidate distinguishes the three steps: OCR and ticket review, explicit local save to Ticket Pulse, and independent live evidence. Only a complete reviewed ticket can enter this new Pulse path. The tracker keeps exact selection terms (including ladder and contract side) and ticket-scoped leg IDs, not the raw image or full OCR/paste text. It shows all saved legs, including unsupported selections.

No provider is called automatically for these imports. The existing NFL player-progress request is not proof of an imported event or an official ticket grade. A score, quote, game clock, screenshot and candidate matchup are not settlement. The status contract requires exact ticket, leg, event and selection identity; stale or missing evidence stays Unknown, a final game without an official market grade stays ungraded, and only a verified loss can mark the ticket eliminated. No new provider service, cash-out, wager placement or automatic user notification is enabled.

Real-format import regression targets: priced sportsbook team-moneyline detail versus header/status rows; mixed-sport contract combos across overlapping screenshots, including a missing displayed quote and changing quotes for the same terms. Original customer images and OCR payloads must not be committed or sent to external testing services. The next live work is an explicit verified event-linking flow, budget-bounded source status lookup, and independent market grading as supported. Keep any unsupported selection Unknown and show it in the denominator.


### Reviewed Pulse incident acceptance

Run `npx vitest run src/core/live/__tests__/reviewedTicketFollow.test.ts src/components/track/__tests__/ReviewedTicketFollow.test.tsx` against the exact candidate commit. Record its SHA and results. The fixture gate tests each incident on its own: stale or mismatched data stays Unknown, fresh final scores without a grade stay Awaiting grade, and mirrored, competing, incomplete or misbound grade records cannot confirm or overwrite settlement.

A verified grade must arrive from the trusted server join with an explicit settlement authority and stable record ID. Verified grades are retained as historical results, not expired like a live score. A revision must explicitly reference the prior record, retain the exact selection and authority, and advance in observation time. Only a complete, bounded, unbranched chain can revise a grade. The evaluator does not authenticate a provider or infer authority from a display name; the future join must do so and keep settlement history available. These synthetic tests establish decision behavior only. There is no live grade adapter, new dependency, provider request, or external effect.


### Private local ticket review

The screenshot and paste workflow on `/ingest` now uses the existing deterministic parser in a lazily loaded browser bundle. Raw OCR and pasted text are neither posted to the parsing endpoint nor saved in new reviewed drafts. The default path does not upload the file; explicitly opting in to save an original still uses the existing signed-in upload route. Opening X-Ray can request research using reviewed selection fields, not the source image or raw ticket text. The legacy same-origin `/api/slips/parseText` route remains for older tracker/control flows; this is not a claim that every intake surface is local.

Regression tests must check request egress and saved data, not just UI copy. Maintain coverage for screenshot provenance, overlap/partial import, explicit confirmation and manual corrections, and synthetic private ID markers that must not enter a reviewed draft or outbound request.

### Pulse-first sports pilot

A complete reviewed screenshot or paste can open Pulse directly; X-Ray remains optional. Only an explicit save after review stores the structured selections. The pilot is deliberately limited to NFL receiving-yard overs and integer ladders, with an on-demand lookup. The bettor chooses an absolute Eastern game date and confirms the provider-listed matchup. The server matches the provider’s GlobalGameID, ScoreID and GameKey, teams and date against the actual box score, then requires a unique exact player name, valid player identity, a team in that event and a fresh provider update. A clock is displayed only when separately timestamped and valid. Off-market, mismatched or stale data does not produce a provider sample. An exact, fresh sample is explicitly provider-reported and unverified; Pulse returns no yards-to-line result or threshold verdict without independent corroboration. Final status is provider-reported and remains Awaiting grade; there is no settlement adapter, automated bet or cash-out.

The preview-only server flag `PULSE_NFL_PILOT_LIVE=1` must be scoped to the authenticated pilot branch, not all previews. Keep it off until protection and SportsDataIO live entitlement have been verified. Uses the existing credential by header, no new service, and makes requests only on user action with short timeouts, bounded cache, in-flight dedupe and per-instance limits. These are not a durable cross-instance budget control. Schedule selection and exact box validation are separate; neither an entered date nor an OCR label is proof of a match. The box score does not attest to a book's market or ticket status.

[SportsDataIO NFL API](https://sportsdata.io/developers/api-documentation/nfl) documents ScoresByDate and Box Score Live & Final. The [NFL data dictionary](https://sportsdata.io/developers/data-dictionary/nfl) documents Eastern timestamps. Fixture tests are not proof of live entitlement, real data cadence or official grading. Before inviting five volunteers, Chris and Omar should use physical iPhone Safari to import, confirm, open Pulse, match a supported game, check a fresh stat, and return to a saved ticket. On two game nights use existing slips only, note where users get stuck and what they switch to, and check whether they return unprompted. Keep participation and any data collection opt-in; record no raw screenshots or account IDs. Stop short of production promotion while any release gate is open.

**December 6 live acceptance: blocked.** Protected ResearchBets preview `9094560` matched Philadelphia at Arizona (SportsDataIO event `19642`). A synthetic Trey McBride 50+ receiving-yards request returned HTTP 200 with Unknown at 15:23:10 MST. The retry at 15:24:17 MST returned 42 receiving yards (provider stat timestamp 15:23:55 MST) with the clock at Q2 0:42. The [Cardinals' box score](https://www.azcardinals.com/game-day/2026/week13/eagles-at-cardinals/box-score) showed 43 yards already at Q2 1:16; [ESPN play-by-play](https://www.espn.com/nfl/playbyplay/_/gameId/401873104) recorded a 29-yard catch and a 14-yard catch by that point. The exact-head code passes the integer provider field through; Pulse did not subtract a yard. An earlier official Eagles box snapshot showed 29 at Q2 2:00, consistent with an earlier game position rather than an independent 42. This evidence does not establish whether the discrepancy was a provider correction, feed variant or another upstream issue. SportsDataIO [documents possible scrambling in some data](https://sportsdata.io/help/scrambled-data); this does not identify the account's entitlement or the cause of this sample.

Keep the release gate open. Verify the existing feed's data mode and compare exact in-game samples at matching play boundaries before restoring distance-to-line calculations. Distinct allowlisted Unknown responses now separate unusable provider game state or yardage from transport/unavailability without exposing raw provider records. No new provider traffic, permissions, spend, data source or settlement path is added by this change.

#### Historical Pulse QA without a live feed

The route regression uses completed-play receiving totals from the [NFL gamebook](https://static.www.nfl.com/image/upload/v1757060603/gamecenter/f5908b6d-311e-11f0-b670-ae1250fadad1.pdf) for Dallas at Philadelphia on September 4, 2025. CeeDee Lamb's total goes from 100 (Q3 1:46) to 97 (Q3 0:27), then finishes at 110. The test wraps those public reference points in synthetic schedule and box-score responses and sets a local test clock. It exercises both exact endpoint paths, derives no progress to the line, rejects expired observations and keeps final separate from grading. No external API is called and no runtime clock or date guard is loosened.

The [Dallas at Seattle gamebook](https://static.www.nfl.com/image/upload/v1796730531/gamecenter/ac207eae-4feb-11f1-abca-2c54536568a9.pdf) adds a nullified-play scenario. Jaxon Smith-Njigba has 8 receiving yards after Q1 12:46; the apparent 5-yard catch at Q1 2:59 is no play after defensive holding, so the cumulative fixture stays at 8. At Q3 13:32 it moves to 32, where it finishes. The synthetic 30+ ladder stays unverified at every mocked live snapshot, and the final stays Awaiting grade. This exercises the route's handling of cumulative box-score frames, not play-by-play parsing, live-feed entitlement, customer ticket data, or actual settlement.

[SportsDataIO Replay](https://sportsdata.io/developers/replay) is a separate possible integration check. Its public catalog requires sign-in and does not verify these exact endpoint paths for the opening-nights package. When authorized access exists, verify both paths and time semantics in the package first, then replay at matched completed plays using a test-only clock. If only the box score is available, keep the synthetic schedule and label the evidence accordingly. Neither the gamebook regression nor the historical Replay proves live-feed entitlement or production accuracy.

### Old-slip Ticket Autopsy draft

Open Review → Import an old slip, confirm one ticket’s exact visible selections, then Open Ticket Autopsy. The old slip does not have to come through Pulse. It can be partial, but must show its coverage gap and only review confirmed selections. Each visible mark is transcribed by the user: hit, miss, push, void, injury covered, or unknown. Green plus an explicit injury-covered badge is not a hit; a shield alone is not proof of coverage. Don’t infer payout, book verification, first failed leg, or a pregame thesis from a box score, a past clock, quote, reward balance, boost badge, or cut-off ticket. Imported annotations are view-local and excluded from settled performance history. Raw text remains on-device through the existing private ingest path and original screenshot storage is still opt-in.

Acceptance examples from de-identified patterns: a finished NFL slip with misses and hits, protecting a player across two distinct markets, and nested multi-game pages with repeated rows. Compare overlapping pages manually for sportsbook layouts; automatic page grouping and icon/strike-through OCR are explicitly not supported here. Multiple underlying tickets or conflicting headers must be separated or reviewed as partial. Do not import live screenshots as settled evidence. Further work: verify box scores against exact market terms, preserve each book’s actual settlement labels and return fields separately, and only compare against original decision-time evidence when the same ticket has a pregame snapshot. Never commit originals, account IDs or raw OCR.
