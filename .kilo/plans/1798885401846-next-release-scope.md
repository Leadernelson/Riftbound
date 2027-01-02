# v0.2.0 — Collect, move, scan faster

## Context

- Offline-first PWA ("Eep") in `Leadernelson/Riftbound`, currently `0.1.0`.
- Current capabilities: camera scan with explicit domain + Power/Might facts, frozen-frame review, visual matching within the fact bucket, manual add/undo, local IndexedDB collection with counts, collection-first deck builder, live 1v1 Constructed legality, content-only deck saves, and offline PWA support.
- README near-term roadmap: collection search/filters, collection import/export, batch/rapid scan feedback, foil/glare handling.
- No open GitHub issues. Two open Dependabot PRs: #8 (transitive `minimatch` 11.0.23 → 11.0.31, lock-only) and #9 (devDependency `vite` 8.4.5 → 8.4.6 plus `rolldown` 1.5.1 → 1.6.0 and `@oxc-project/types` 0.163.0 → 0.164.0). Both have passing CI; Pages deploy is skipped for PRs.
- Code review findings to account for:
  - `public/manifest.json` uses absolute `/` paths while Vite base is `/Riftbound/`, so PWA install/icons may break on GitHub Pages.
  - Service worker uses `skipWaiting`/`clientsClaim` with no update prompt, so users can silently run stale code.
  - IndexedDB quota/abort errors are largely swallowed in `main.js`; a failed save can desync UI with no actionable message.
  - `card-hashes.json` (~827 KB) is precached with all app assets, making the initial offline payload much larger than the README claims.
  - Unknown/partial collection entries can break collection rendering; deck editor hides unresolved cards while validation/ownership treats them differently.
  - Rune 3-copy behavior is ambiguous and currently exempt; `buildSuggestedDeck` can produce 12 copies of one rune.
  - Multi-tag Legend champion resolution can pick the wrong champion when multiple tags own Signature cards.
  - Changing domain in review does not recompute the fact exemplar pool/suggestions, so Power/Might chips can go stale.

## Recommended scope

One coherent release: **v0.2.0 — collection portability, deck sharing, and faster scanning**.

Four epics:

1. **Collection management & data portability**
2. **Deck portability & library**
3. **Scanner throughput & feedback**
4. **Platform reliability & release quality**

Explicitly deferred: multiple collection profiles, cross-device sync, wishlist/comparison across decks, alternate-printing picker, and a full foil/glare descriptor overhaul. The foil/glare work should be a benchmark-backed spike with a ship/no-ship decision.

## Workstreams and tasks

### 1. Foundation (do first; shared by the other epics)

- Introduce an explicit unknown/partial-data model for collection and deck entries:
  - Render unknown cards instead of dropping or crashing them.
  - Provide remove/replace-by-code actions.
  - Adjust validation/ownership so completeness, missing counts, and ownership are honest when unresolved cards exist.
  - Sanitize legacy/imported entries on load and define unknown-card policy for import (quarantine/warn vs reject).
- Harden IndexedDB writes:
  - Detect `QuotaExceededError`, transaction abort, and DB upgrade/open failures.
  - Surface actionable errors and preserve in-memory state/UI consistency.
  - Add a migration/upgrade error path; do not silently lose data.
- Define versioned serialization formats for:
  - Collection backup/restore (JSON; optional deck backup).
  - Deck export/import (text and/or JSON) with card codes + IDs, content-only data, and explicit merge/replace/duplicate rules.
- Add pure parser/validator/unit-test seams before UI work so merge/replace, duplicates, unknown cards, and malformed input are testable without the browser.

### 2. Collection management & data portability

- Add collection search/filter/sort by name, set, domain, type, rarity, and number/short name; show result counts.
- Add quick `+` quantity edits, set quantities, and undo for bulk edits; define delete-at-zero behavior.
- Optional grouping by name with printing breakdown (view-only; do not change per-ID storage semantics).
- Add JSON backup/restore with schema/version metadata, and CSV import/export if chosen:
  - Export preserves alternate printings as separate entries/counts.
  - Import supports merge-first vs explicit replace, with a preview and pre-restore backup.
  - Use IndexedDB transactions so restore/import is atomic; preserve existing data on quota/abort.
  - Sanitize counts/IDs, reject duplicate IDs in a file, and handle unknown/legacy entries explicitly.
  - Document CSV quoting, leading zeros, and spreadsheet formula-injection risks if CSV is included.
- Tests: filter/sort/normalize/aggregate; plus/minus/set quantity; bulk undo; JSON/CSV round-trips; malformed/duplicate/unknown/zero/negative input; import→clear IndexedDB→import compare; quota abort leaves data intact; app reload persistence.

### 3. Deck portability & library

- Add deck sharing/import:
  - Versioned text export/import and/or structured JSON, with card codes plus IDs for resilience.
  - URL/hash share with clipboard and Web Share fallback; never trust payload IDs, timestamps, or legal flags.
  - Import preview/confirm, assign a new deck ID, handle duplicate deck names/IDs explicitly, and show unresolved/removed cards as warnings.
  - Legacy deck shapes pass through the existing migration; import never auto-saves silently.
- Add deck library management: search/filter/sort, duplicate with a new ID, export all decks (content-only), and safe multi-select delete with confirmation/undo where practical.
- Optional: combined missing/wishlist across saved decks (sum vs best-single semantics, shared owned copies, unknown cards separate). Defer deck comparison/diff.
- Fix known rules/UI gaps:
  - Clarify or enforce the rune 3-copy rule; if runes are exempt by the real rules, document it and add a test; if not, fix `canAddCard`, `buildSuggestedDeck`, and `applyRuneSplit` together.
  - Fix multi-tag Legend champion selection with deterministic scoring/tie-breaking and a synthetic two-tag test.
  - Make deck editor/ownership consistent for unknown cards.
- Tests: text/JSON round-trips, alternate printings, duplicate names/IDs, unknown/removed cards, illegal/incomplete imports, duplicate deck IDs, library duplicate/export-all/bulk delete, revalidation after collection changes.

### 4. Scanner throughput & feedback

- Add an opt-in rapid/batch mode:
  - Auto-add only when the fact bucket is a singleton and confidence/margin clear a configurable threshold; otherwise show review.
  - Add haptic/audio feedback on add and an always-available Undo; never silently auto-add ambiguous or low-confidence cards.
  - Return to live view after an add and preserve the current domain/facts behavior.
- Fix domain-switch staleness: recompute the exemplar pool, fact read, and suggestions when the domain changes in review.
- Surface confidence/margin/top candidates where useful; force manual fact correction on ambiguity; show a clear empty-bucket fallback instead of a blank suggestion list.
- Expand the crop/rotation search modestly (e.g. sleeve/angle/background offsets) and benchmark it; full perspective correction is a separate spike if CPU/accuracy justify it.
- Upgrade the benchmark: labeled foil/sleeve/angle/lighting sets, top-1/top-3 accuracy, latency p95, and a regression gate.
- Foil/glare spike: test specular masking/glare handling and any descriptor changes; require a benchmark gain and hash-rebuild cost estimate. Ship only if validated; otherwise defer to v0.3.
- Tests: rapid auto-add threshold/margin/undo, domain-switch recomputation, ambiguity/empty-bucket behavior, benchmark regression.

### 5. Platform reliability & release quality

- Fix the manifest to use the Pages base (`/Riftbound/`) or relative URLs, add `scope`, and verify install/offline on GitHub Pages.
- Add service-worker update UX: show a "new version available — reload" prompt, guard against double reloads, and preserve offline behavior.
- Split `card-hashes.json` out of the precache; use runtime caching/loading state for the card data, and verify offline first-load behavior and precache size.
- Add CI coverage: Node 20/24 matrix (the README supports Node 20+; CI currently runs 24), PR concurrency cancellation, and optionally a PR build artifact; keep Pages deploy on master.
- Add tests for DB round-trips/quota with `fake-indexeddb`, matcher contracts, and basic accessibility smoke checks (focus/aria) where practical.
- Add `docs/ARCHITECTURE.md` (data flow, IndexedDB schema, matcher pipeline, service-worker caching) and update the README bundle-size claim and roadmap.
- Dependabot: merge #8 now (lock-only, low risk). Evaluate #9 after `npm run build` and tests; check bundle/chunk and service-worker output, and hold #9 if the bundler change produces unexpected output. Then merge both before the release candidate if clean.

## Sequencing

1. **Foundation + platform quick fixes:** unknown/partial-data model, IDB error handling, serialization formats, manifest/SW/precache fixes, and PWA install/offline verification.
2. **Collection work:** search/filter/quick edits/bulk undo, then JSON/CSV import/export UI and restore safety.
3. **Deck work:** export/import/share, then library search/duplicate/export-all/bulk delete; add combined missing only if scope allows.
4. **Scanner work:** rapid mode plus domain-switch/ambiguity fixes and benchmark upgrade; run the foil/glare spike in parallel with a hard decision gate.
5. **Release candidate:** full CI (lint, format, tests, build), manual PWA/offline/update testing, scanner benchmark review, docs/CHANGELOG/version bump, and merge clean Dependabot PRs.

## Data and migration notes

- Stay on IndexedDB schema v2 for v0.2.0. Collection entries remain per card ID with counts; decks remain content-only.
- Do not add profiles or compound keys yet; that is a separate v3 migration and should follow backup/restore.
- Keep filter/grouping/aggregate logic in memory or pure helpers; add DB indexes only if profiling shows `getAll()` + filtering is insufficient.
- Backup/restore formats are versioned and validated. Prefer merge-first with preview; explicit replace requires a pre-restore backup and atomic transaction.
- Scanner changes are state/UI/benchmark work; no card-data migration. Any descriptor change must bump the hash schema/version and regenerate hashes.
- Deck import assigns new IDs and revalidates live; never persist legality/ownership/missing data.

## Validation plan

- Automated: `npm ci`, `npm run lint`, `npm run format:check`, `npm test`, `npm run build`.
- New tests for every pure parser/filter/validator and every risky UI flow; app-flow tests with `fake-indexeddb` for import/export, quota aborts, reload persistence, deck revalidation, and scanner rapid/domain-switch behavior.
- Benchmark: compare current vs candidate matcher on labeled captures; require no regression and report accuracy/latency changes before any descriptor/hash change.
- Manual: GitHub Pages install and offline reload; service-worker update prompt; import/export on Chrome and at least one second browser if feasible; rapid scan with real foil/sleeved/angled cards; confirm undo and auto-add boundaries.

## Risks and mitigations

- **Data loss from restore/import:** atomic transactions, preview, explicit merge/replace, pre-restore backup, and tests for quota/abort.
- **False-positive scanner auto-add:** opt-in rapid mode, singleton fact bucket, confidence/margin threshold, explicit Undo, and adversarial benchmark cases.
- **Hash rebuild churn:** keep foil/glare as a gated spike; bump schema/version and benchmark before regenerating hashes.
- **Service-worker double reload/stale cache:** update prompt with a reload guard and controlled `skipWaiting`/client-claim behavior.
- **Manifest/Pages breakage:** use base-relative URLs and verify install/offline on Pages.
- **Offline regression from splitting precache:** keep card data cached at runtime, show loading state, and test offline cold load.
- **Scope creep:** defer profiles, sync, wishlist/comparison, alternate-printing picker, and additional play formats to later releases.

## Decisions needed (with recommendations)

1. Include deck sharing/library in v0.2.0 or defer to v0.3? **Recommendation: include a minimal version** (text/JSON export-import, library duplicate/search); defer wishlist/comparison.
2. CSV support? **Recommendation: JSON first**; add CSV export-only or a strict simple importer later if users ask.
3. Rapid auto-add default? **Recommendation: opt-in toggle with confidence gating and Undo**, not global silent auto-add.
4. Foil/glare in v0.2.0? **Recommendation: benchmark spike only**; ship descriptor changes only with a measured gain.
5. Dependabot #9? **Recommendation: merge #8 now; merge #9 after build/SW output verification**, otherwise hold.
6. Profiles/sync? **Recommendation: defer** until backup/restore and the current collection model are stable.
