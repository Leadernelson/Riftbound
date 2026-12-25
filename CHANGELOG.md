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
- Scanner Might/Power verification: `card-hashes.json` (now ≈772 KB, format version 2) stores tiny grayscale patches of each portrait card's printed Might and Power corners. Each scan tick re-ranks the top 24 visual candidates against those patches, breaking near-ties without letting stats add confidence on their own.

### Changed

- Renamed the app identity to **Eep** so the project does not use Riot Games'
  Riftbound trademark as its name. The GitHub repository name, Pages URL, and
  local storage keys are unchanged; descriptive references to Riftbound remain,
  along with updated trademark attribution.
- Scanner crop grid now tests 17 framing offsets per scale (center, diagonal
  ±10%, and half steps at ±5%) instead of 5, so diagonally shifted and slightly
  off-center cards stay in the visual candidate list. Crops still stop early once
  one reaches 95% confidence.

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
