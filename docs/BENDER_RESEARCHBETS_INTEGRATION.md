# Bender × ResearchBets: screenshot-first integration contract

Status: implementation in draft pull requests; NOT released.
Canonical authorities: `docs/CANONICAL_PRODUCT.md`, `docs/STRATEGY.md`, `docs/ARCHITECTURE.md`.

## Dependency map

| Capability | Authority and current reuse | Gap / intentionally not duplicated |
| --- | --- | --- |
| Bender navigation | Bender `site/index.html`, `site/research-bets/index.html` | Existing local parlay math not mounted in entry route |
| Screenshot OCR | ResearchBets `src/features/ingest/ocr/ocrClient.ts` (Tesseract), `app/(product)/ingest/IngestPageClient.tsx` | OCR is not layout-grounded, no authoritative sportsbook-specific image extractor |
| Text extraction | `app/api/slips/parseText/route.ts`, `src/core/track/slipParser.ts` | Parser-derived values require row-by-row human confirmation |
| Stored artifact review | `src/core/bettor-memory/{parser,service.server,review}.ts` | Original upload opt-in; not a verified wager or outcome |
| Draft identity and confirmed state | `src/core/slips/draftSlipStore.ts` | Canonical draft stores raw OCR, parser candidate, user-confirmed fields, status, same slip/trace identity |
| Ticket structural risk | `src/core/slips/slipIntelligence.ts`, `src/components/xray/XRayBriefing.tsx` | Do not create an independent Bender risk engine; structural scores are not probabilities |
| Lifecycle and routes | `src/core/nervous/routes.ts`, `src/core/track/fromDraftSlip.ts` | Bender's domain cannot safely share session or OCR state without future bridge |
| Historical memory | `src/core/bettor-memory/service.server.ts`, verification records | Proposed screenshot is not a wager; settled label is not proof of win |
| Odds/stats/injuries | `src/core/providers/registry.server.ts`, TheOddsAPI, SportsDataIO, `injuriesProvider.ts` | Provider coverage can be absent/demo; injury fallback not live news |

## Chosen integration

Bender owns three research destinations: Bitcoin, SPY, ResearchBets.
The Bender `/research-bets/` page directs to the canonical ResearchBets
`/ingest?entry=bender` route. This is a **branded cross-site handoff**.
No screenshot bytes, ticket payload, credentials or account data pass in URLs.

ResearchBets owns OCR, candidate correction, `DraftSlipStore`, canonical
`/stress-test` and tracking. No iframe or parallel betting engine. A
future server-side bridge requires an agreed identity/auth protocol, owner
authorization, signed transfers and real QA; it must not be inferred from
shared branding or similar paths.

## Review contract

1. Image input: local PNG/JPEG/WebP, at most four images, max 8 MiB each.
   Camera/HEIC support depends on the browser; HEIC needs conversion.
2. Local OCR creates an untrusted text representation. Original image preview
   remains local unless user expressly opts in to authenticated artifact upload.
3. `/api/slips/parseText` returns parser candidates with evidence hints.
   Missing/ambiguous fields are not automatically confirmed.
4. Users edit each candidate or add/remove rows, explicitly confirm each,
   and separately select proposed/placed/live/settled/unknown status.
5. `DraftSlipStore.ingestion` retains original OCR, initial candidates,
   confirmed normalized legs, ticket status, confirmation timestamp,
   and the optional saved-artifact reference. `slip_id` / `trace_id`
   persist when navigating to X-Ray. `fromDraftSlip` preserves entry source.
6. Reviewed draft analysis never by itself creates placed-bet history.
   Changes and outcomes require separate future lifecycle verification.
7. Data gaps, prices and provider coverage are never represented as live,
   verified or a calibrated probability merely because parsing succeeded.

## Security scope and limitations

The server signed-in upload route validates MIME/signatures, byte size and
dimensions, authenticates the owner, and uses a canonical filename. Upload
rate limiting is currently in-memory and may not be globally distributed.
Image decoding, media malware scanning, secure preview TTL validation,
and account-specific storage-policy penetration testing still require
independent review. Text parsing is bounded and rate limited.

## Ownership boundaries (engineering workflow)

- Product/architecture: Bender navigation, contract review and route governance.
- Ingest/OCR: image handling, parser candidate correction, fixtures.
- Market integrity: provider coverage and source timestamps; no demo as live.
- X-Ray: canonical structural engine, unknown correlation bugs, calibrated language.
- UI: phone-first review and readable primary action.
- QA/security/release: checks, real screenshots, privacy, mobile and explicit release go/no-go.

## Unmet release gates

- GitHub workflows, `npm run check`, `verify:landing`, `audit:journey`,
  full test suites must pass with verifiable logs.
- Real anonymized FanDuel/DraftKings/PrizePicks images and independently
  validated extraction metrics (precision/recall and leg completeness).
- Stale/offline provider and special combined-price acceptance cases.
- Accessibility and 390 × 844, narrower phones, real Safari walkthrough.
- Verification of private artifact access, storage policies, account ownership,
  and memory anti-promotion invariants.
- End-to-end Bender BTC/SPY regression and approval before production release.

Go/no-go: **NO-GO** until all release evidence is obtained.

## 2026-11-21 screenshot integrity hardening

- The canonical text parser now joins adjacent player-name / directional-market /
  American-odds rows, preserving both signed odds and explicit direction.
  Ticket-level NBA/NFL labels are only inherited when unambiguous; unobserved
  direction and thresholds require human selection.
- Multiple screenshots are OCR-read and parsed separately, with a source-image
  index retained for every candidate and tracked leg. Repeated candidate rows
  are flagged for manual reconciliation, not silently dropped.
- If a screenshot cannot be read, successful image text remains available but
  analysis requires the user to explicitly acknowledge and correct the
  incomplete capture.
- Sportsbook branding is an unverified OCR suggestion, preserved separately
  from the user's editable sportsbook selection.

### Independent synthetic-image OCR smoke evidence (not sportsbook accuracy)

Two **synthetic** 390 × 844 high-contrast mobile ticket images were generated
with known text (one FanDuel-style NBA ticket and one DraftKings-style NFL
ticket). Native Tesseract CLI 5.5 recovered **all 10 text rows in each**
(20/20 line-level rows). Heavy Gaussian blur (radius 3.8 px) produced no
usable text for either image. The app's browser Tesseract pipeline may differ
from the native CLI, so these results verify only an independent OCR baseline
and leg-layout feasibility. They do not establish production screenshot
accuracy or any predictive sports-model accuracy. No real sportsbook images
were used and no precise recall metric for real-world screenshots is claimed.

The automated UI and parser tests use controlled OCR responses and cover
split rows, multi-image provenance, repeated OCR rows and partial OCR failures.
Real anonymized sportsbook images and mobile-device testing remain release
gates.

## Additional user-provided screenshot layout audit (November 21, 2026)

The user supplied nine image examples representing different sports-research
ticket layouts. The underlying full-screen images contain private chat/app UI;
**none of the original images, chat participant names, phone indicators,
account IDs, exact wager amounts or personal messages are committed to GitHub**.
The code fixtures are newly authored synthetic text/layout variants.

| Layout family | Visible structural challenge | Required behavior |
| --- | --- | --- |
| Kalshi 10-market combination | Cropped list shows fewer selections than declared | Preserve 10 as stated count, warn about hidden legs |
| Kalshi closed positions list | Two adjacent tickets have different declared counts | Reject coalescing unrelated instruments |
| PrizePicks four-projection lineup | Fantasy score, rebounds+assists, PRA and special projections | Preserve named markets; unknown types remain review-only |
| Kalshi 12-market card/link preview | Short preview hides ten selections | Do not invent missing rows or a complete risk grade |
| Unbranded quote list | Several sports and per-contract percentages without platform name | Label quotes as contract values, provider unverified |
| Long prediction combo | Multi-sport outcomes and repeated teams | Don't infer unsupported identity or game correlation |
| Closed sports position | Green/red visual marks with separate outcome status | Closed is not proof of won, payout or reviewed result |
| 11-leg SGP+ | Two same-game groups and other selections, combined +price | Keep group and official price, never multiply subleg quotes |
| Live five-market combo | Current 90–100% quotes, open markets and stated return | Quote != settled outcome or calibrated win probability |

### Evidence, accuracy, and privacy

- The known fixtures originate from **manual visual inspection** of the
  screenshots. Automated regression fixtures intentionally substitute synthetic
  monetary values and omit group-chat / account data.
- These fixtures test typed extraction, candidate counts, source confidence,
  special market abstention and signed-odds separation. They **do not prove
  full-image OCR accuracy**; automated browser tests still stub Tesseract.
- Do not build bettor-history or account balances from these reference images.
  They were shared for product development, not as a verified wager ledger.
- Benchmark on private, user-approved, cropped and anonymized ticket images
  with independently reviewed leg-field expectations before production.
- The screenshot preflight can explain unknown selections and pricing, but
  must not be mislabeled as the canonical evidence-backed Ticket X-Ray.
- All new provider-specific extraction should remain behind a reviewed adapter
  and may be disabled without affecting BTC or SPY.

### Next engineering increment

Complete privately scoped fixture storage and a real browser/phone OCR
walkthrough. Add explicit contract types, quote provenance and verified odds
provider coverage before enabling prediction-contract and SGP+ tickets for
canonical X-Ray. No production deployment until the release checklist passes.

## 2026-12-06 Pulse ticket identity hardening

- A new screenshot batch, an explicit new pasted ticket, or replacing the
  pasted source after saving begins a new ticket. Cropping/retrying the same
  batch and correcting reviewed rows preserve the original identity. A resume
  link that references a different ticket cannot silently reopen another draft.
- Distinct reviewed tickets are retained even when their terms and save times
  coincide. Pulse opens the requested saved ticket first and reveals the rest
  of the local list in groups of five, within the existing 20-ticket cap.
- No provider request, upload, grading, or cross-device sync is added.
  Legacy tracking paths are outside this change. Live box-score fidelity,
  cross-project preview access and physical iPhone Safari remain open.

### Mounted Bender navigation and Sports entry

The mounted site uses the parent Bender / Chris × Omar shell. The navigation
label is Sports, while ResearchBets remains the workspace name. The CSS in
`app/bender-shell.css` mirrors Bender's `site/bender-shell.css` so an isolated
preview does not depend on the production site. Update the pair together.
Mounted Sports leads with screenshot import, saved Pulse and old-slip review;
game and ticket research open on demand. Standalone ResearchBets retains its
previous entry. This change does not alter providers, screenshot handling,
settlement, preview protection or production routing.

### Private same-deployment walkthrough lane

A separate preview-only branch packages the reviewed Bender web assets from
`a2678d32521e54d86ca6590b9990ccaade2d0517` alongside mounted ResearchBets, behind
the existing ResearchBets Vercel protection. The entry is
`/research-bets/bender-preview`. The generated bundle contains only pinned
HTML, CSS and browser JavaScript, with source SHA-256s and explicit route
remapping. It can be regenerated using
`node scripts/stage-bender-walkthrough.mjs <Bender checkout> <commit SHA>`.

Use synthetic slips only. Production or a different preview branch cannot
serve the walkthrough. Server saves and provider requests are blocked; market
Practice mode is simulated. This verifies navigation and local intake, Pulse,
and Autopsy, not live feeds, settlement, production routing or physical Safari.
Do not merge this preview branch into the production release stack. The
production two-zone architecture and protections are unchanged.

Self-audit after staging: the preview blocked first-party API writes, but the
in-app login page and screenshot-saving checkbox were still visible. The
preview now disables the browser backend and in-app login, and does not offer
account screenshot saving. Vercel authentication remains in place. Normal
ResearchBets sign-in and uploads are unchanged. Do not use the older immutable
walkthrough URL for device acceptance.

### Ticket privacy and local Autopsy memory

The legacy Track form now parses pasted text and screenshot OCR with the same
on-device parser as Intake. Raw text stays in the edit view, is not sent to
the legacy parser, and is not included in saved tracking records. Live polling
now transmits only the ticket and selection fields needed for provider matching;
old complete ticket shapes are accepted but their extra fields are discarded.
Control sends only the labelled demo sample. For real old slips it links to
canonical Intake and Autopsy. The compatibility text-parsing API still exists
for explicit callers; it is not used by those real-slip browser flows.

Autopsy reviews are not saved automatically. The user can opt in to save the
reviewed selection terms and self-reported marks on that browser, capped at 20.
The Review page can reopen them after the original draft is gone. Corrections
to selection terms do not inherit the old marks. The local store contains no
raw screenshot, OCR, source artifact IDs, or payouts and is separate from
verified grades, analytics, and performance history. No cross-device sync.

### v2.1 integration checkpoint

This non-production integration includes the evidence, local import, NFL
Pulse, Autopsy, ticket identity, shared shell, and privacy/memory stack
(#352–#357 and #359). It excludes #358's offline walkthrough packaging and
the older #347/#348 alternatives. No provider credentials, feature flags or
security settings are changed here. Do not merge to main until the paired
release candidate is verified, an actual iPhone passes the walkthrough,
live receiving-yard progress is compared to the game source, and hosted
checks run on the exact head. Local device notes and ungraded stats are not
settlement evidence.

### Protected iPhone continuity candidate (December 6, 2026)

The offline walkthrough now pins the shipped surfaces under test to Bender release branch `ed1fed61b2d5bd739f84fb6cb467359eaa4337e0` and includes ResearchBets safeguard `8c0da37722973a3bb70b8690a42bfb8971b2779b` (release branch plus draft #361). This is a QA-only pairing on one origin under existing Vercel authentication. It leaves public aliases, provider settings, account features and production Git branches unchanged. Do not treat it as proof of the production multi-zone rewrite, sportsbook settlement, or live feed accuracy.

Physical iPhone Safari check, with a synthetic slip: open Home → BTC → SPY → Sports and check the same four tabs stay visible; import and review the exact selection; open Pulse without X-Ray; return Home; then open Review, record a local Autopsy mark and reopen it. Confirm no account prompt or upload is required. Automated device QA also checks that client lifecycle telemetry is not attempted, and that on-demand sports API calls return the preview-only disabled response. Verify Safari separately from simulated viewports. The feed remains intentionally off; an unavailable schedule or Unknown live stat in this walkthrough is expected.
