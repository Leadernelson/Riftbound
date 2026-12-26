# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Vitest + jsdom test suite covering Constructed deck rules, autobuild
  suggestions, UI rendering, and the end-to-end app flow.
- ESLint and Prettier configuration with `lint`, `format`, and `format:check`
  scripts.
- Unified CI workflow that checks pull requests and deploys `master` to GitHub
  Pages after checks pass.
- Contributor documentation: README screenshots and badges, contributing guide,
  code of conduct, security policy, support guide, issue forms, pull request
  template, Dependabot config, and code owners.
- Social preview image and app screenshots under `docs/`.
- Recommended builds: up to three collection-first deck suggestions ranked by owned cards, automatic Legend selection when none is owned (marked "Legend not owned — you'll need 1 to play"), Recommended as the default in that case, and empty/no-main-deck states that avoid filler suggestions.
- Scanner fact workflow: `card-hashes.json` (now ≈827 KB, format version 3) stores gradient/high-pass feature patches for the printed Might (top-right) and Power (top-left) corners. Scanning is explicit: pick a domain, tap **Scan card** to freeze a frame, review auto-read and editable Domain/Power/Might chips, then tap a suggestion to add one copy with **Undo**. Suggestions come only from the confirmed fact bucket, ranked visually inside it, and unknown-domain cards stay reachable.
- Scanner tests covering fact buckets, editable stat chips, domain memory, and the full capture → review → add → Undo → Retake flow against `example RAD SP4.png` when present.

### Changed

- Renamed the app identity to **Eep** so the project does not use Riot Games'
  Riftbound trademark as its name. The GitHub repository name, Pages URL, and
  local storage keys are unchanged; descriptive references to Riftbound remain,
  along with updated trademark attribution.
- Scanner crop grid now tests 17 framing offsets per scale (center, diagonal
  ±10%, and half steps at ±5%) instead of 5, so diagonally shifted and slightly
  off-center cards stay in the visual candidate list. Crops still stop early once
  one reaches 95% confidence.
- Replaced the continuous 500 ms scan loop, sticky proposition state, and soft
  domain classification with a capture-once review workflow. Power/Might
  auto-reads now come from domain-constrained exemplar matching with explicit
  **Any**/**–** chips and leave weak or ambiguous reads unset.

### Fixed

- Patched two moderate transitive advisories in development dependencies with
  npm overrides (`glob` ^14.0.6, `minimatch` ^11.0.8). Build, test, and
  production checks pass.

## [0.1.0] - 2026-12-25

### Added

- Continuous visual card scanner with precomputed perceptual fingerprints for
  all 1,407 official Riftbound cards, stable proposition chips, domain filters,
  and manual set/number entry fallback.
- Offline-first PWA with IndexedDB collection and deck storage, Workbox
  precaching, camera resilience, and automatic restart after screen lock.
- Collection-first deck builder: Legends ranked by missing cards, owned-first
  auto-proposed legal decks, live Constructed legality checks, explicit saving
  with unsaved-edit guards, per-row ownership badges, and an aggregated
  copyable missing-cards list.
- Constructed rules support for Chosen Champions, 40-card main decks, copy
  limits, domain identity, Signature cards, Unique cards, the banned list,
  runes, and distinct battlefields.
- Legacy deck migration on open, including printing merges and Chosen Champion
  inference, with a prompt when no Champion can be inferred.
