# Eep — Decks I Can Build

[![CI](https://github.com/Leadernelson/Riftbound/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/Leadernelson/Riftbound/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![PWA](https://img.shields.io/badge/PWA-offline--ready-5a0fc8)](https://leadernelson.github.io/Riftbound/)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](package.json)

A lightweight, offline-first Progressive Web App (PWA) for scanning physical **Riftbound™** cards with your phone camera, tracking your collection locally in IndexedDB, and building legal Constructed decks from what you own.

**Live app:** https://leadernelson.github.io/Riftbound/

![Eep social preview](docs/social-preview.png)

---

## Screenshots

| Build from collection                                                | Deck editor                                      |
| -------------------------------------------------------------------- | ------------------------------------------------ |
| ![Build from collection](docs/screenshots/build-from-collection.png) | ![Deck editor](docs/screenshots/deck-editor.png) |
| **Missing cards**                                                    | **Collection**                                   |
| ![Missing cards list](docs/screenshots/missing-list.png)             | ![Collection](docs/screenshots/collection.png)   |

---

## Features

- **Continuous visual card scanner** — Hold a Riftbound card upright inside the `63:88` viewfinder and it matches continuously against precomputed perceptual fingerprints for all **1,407** official cards. There is no per-card scan tap and no camera OCR; **Rescan** just refreshes the loop.
- **Might & Power verification** — Each portrait card also stores tiny grayscale patches of its printed **Might** (top-right) and **Power** (top-left) corners. After the visual pass, the scanner re-scores the top 24 candidates against those patches with a small shift search, so a close runner-up with the printed stats beats a visually similar wrong card. Stats only change the order; they never add confidence on their own.
- **Explicit propositions, never auto-add** — When the best match reaches 50% confidence, up to five cards are offered: one emphasized primary plus a compact row of alternatives. Each chip shows the card's **Might (M)** and **Power (P)**. Tap a chip to add it; the scan panel stays open.
- **Stable, non-jumping list** — The list only changes when a challenger beats the current primary by 5% and holds that lead for ~1.5 s (3 ticks), with both at or above 50%. While the raw match is still moving, the current list stays visible with a subtle "Hold steady — scanning" hint. If no confident candidate persists for ~3 s, the list clears.
- **No instant return after an action** — After tapping a card or choosing **None of these**, the row hides and blocks the previous list until a _different_ card becomes the confident best (and stabilizes the same way). This keeps a wrong or duplicate list from immediately reappearing.
- **Color-coded domain filter** — Domain chips above the viewfinder (default **All**, persisted in localStorage) use color instead of names: Calm green, Fury red, Body orange, Chaos purple, Mind blue, Order yellow, Colorless slate. An explicit non-Colorless domain filters strictly; All uses a soft auto-classification boost/penalty so a wrong guess can't lock the correct card out; explicit Colorless is non-strict with no hard filter. Changing domain resets the sticky list and shows the new domain's candidates immediately.
- **Blur & lighting tolerant** — Works offline even with soft phone focus, uneven lighting, or off-center framing (up to 10%, including diagonal and half-step shifts) using a combined **256-bit dHash**, brightness-normalized **4×4 RGB color grid**, and **8×8 grayscale NCC** re-ranking.
- **Camera resilience** — Requests continuous autofocus, supports tap-to-focus, and automatically restarts the camera stream after locking your phone screen.
- **Manual entry fallback** — Add cards by set code and number (e.g. `OGN 30` or `OGN-030/298`).
- **Local collection management** — Stored privately in your browser's IndexedDB with copy counts (`x1`, `x2`, …) and one-tap removal of a copy.
- **Collection-first deck builder** — The **Decks** tab works from your scanned collection. **Build from collection** ranks all Legends by how few cards are missing for a complete suggested deck (search + All / Owned Legends / Legal now filters). Tap a Legend to get an auto-proposed legal deck: owned copies first, 40 main cards including a Chosen Champion, 12 runes in the Legend's domains (6/6 for two-domain Legends), and 3 different-named battlefields.
- **Recommended builds** — When you own no Legend, **Build from collection** opens Recommended builds: up to three full legal decks chosen by total owned cards, then missing cards, then whether they use an owned Legend. Each suggestion auto-picks the Legend that best fits the collection, keeps exactly one Legend so the deck stays legal, and marks it **Legend not owned — you'll need 1 to play**. A banner offers **Scan cards** and **All Legends**. If you own at least one Legend, the Legend picker stays the default and the **Suggested builds** entry opens the same recommendations.
- **Constructed legality** — Enforces 1v1 Constructed rules live: 1 Legend, exactly 40 main cards (Chosen Champion included and counting toward the 3-copy name limit), max 3 copies per card name, domain identity, max 3 Signature cards matching the Legend's champion, Unique max 1, the banned list in `public/data/banned.json`, exactly 12 runes in the Legend's domains, and 3 battlefields with different names. Illegal edits are blocked with a reason, and rule violations are listed in the editor.
- **Explicit Save & live missing list** — New decks stay in memory until you tap **Save**; saved decks store content only, while legality and ownership are computed live against your collection. Saves are disabled when clean, unsaved edits show an indicator and prompt before leaving, and drafts can be saved badged **Incomplete** or **Illegal** (only legal decks show **Legal ✓**). Each row shows `Owned x/y · Missing n`, and the **Missing** tab aggregates every section with totals and a copyable shopping list.
- **Legacy deck migration** — Existing IndexedDB decks load into the new shape automatically, merging alternate printings by name and inferring the Chosen Champion; decks without one prompt you to choose a Champion when opened.
- **Offline-ready PWA** — Small app assets (≈68 kB JS / ≈20 kB CSS, ≈26 kB gzipped combined) with Workbox precaching for instant reloads and offline use.

---

## How the Scanner Works

Instead of slow, fragile browser OCR, every card in `public/data/cards.json` is pre-hashed once at build time (`scripts/build-card-hashes.mjs`) into `public/data/card-hashes.json` (≈772 KB):

1. Crops 4% off each edge to ignore rounded outer-border jitter.
2. Computes a **256-bit dHash** (`17×16` grayscale horizontal gradient bits).
3. Computes a **4×4 average RGB color grid** (brightness-normalized at match time).
4. Computes an **8×8 grayscale vector** for fast **Normalized Cross-Correlation (NCC)** re-ranking of the top 60 candidates.
5. Stores two small 4-bit grayscale patches of the printed **Might** corner (`24×12`) and **Power** pips (`8×20`). Landscape battlefields have no stat patches and match on visuals only.

On your phone, each scan tick captures up to 51 crops (3 scales × 17 framing offsets: center, full-step ±10%, and half-step ±5%, along axes and diagonals) of the viewfinder, matches them in plain JavaScript against all 1,407 cards, and keeps the best result. Ticks run every 500 ms. The winning crop is then checked against the Might/Power patches of the top 24 visual candidates: the candidate whose stat patches fit the frame best keeps its confidence, and weaker fits are pulled down by at most 0.35, so stats break near-ties without rescuing a weak visual match. A padded capture with a small shift search tolerates slight framing error.

### Continuous propositions & stability

The scanner shows candidates instead of guessing:

- At ≥ 0.50 best confidence, the top 5 cards become proposition chips (primary first, with M/P stats).
- The list only changes when a challenger outranks the current primary by ≥ 0.05 and persists for 3 ticks (~1.5 s), with both at ≥ 0.50. Smaller or fleeting changes leave the frozen list in place with a "Hold steady — scanning" hint.
- If no confident candidate persists for ~3 s, the list clears.
- Tapping a chip adds that card and blocks the whole previous list until a different card becomes the confident best (then it must stabilize the same way). **None of these** blocks the current list. This prevents the same wrong candidates from immediately returning.
- Changing domain resets the sticky state and immediately shows the new domain's candidates.

---

## How the Deck Builder Works

- **Collection-first suggestions** — `src/autobuild.js` picks owned legal copies first, then fills to 40 using type and energy-curve targets, selects the Chosen Champion from Champion units matching the Legend's champion tag, adds 6/6 runes for two-domain Legends (or 12 single-domain runes), and chooses 3 distinct non-banned battlefields while preferring owned printings.
- **Recommended builds** — `getCollectionBuildOptions` scores every Legend suggestion by total owned cards (including the Legend), then missing cards, then whether it uses an owned Legend, then name. With no owned Legend it auto-selects the best-fitting Legend and returns a legal deck missing only that card, clearly flagged as unowned. Collections with no usable main-deck cards return no suggestions rather than filler, and owned runes in the Legend's domains are preferred when filling runes.
- **Live rules engine** — `src/decks.js` validates decks against 1v1 Constructed rules, computes ownership and missing cards from the scanned collection, blocks illegal additions with a reason, merges alternate printings by normalized card name, and migrates legacy records.
- **Content-only saves** — Saved decks contain only `name`, `legendId`, `chosenChampionId`, `mainDeck`, `runeDeck`, `battlefields`, and `updatedAt`. Legality and ownership are never persisted; they are recomputed against the live collection and card database.
- **Card metadata** — `public/data/cards.json` includes a `unique` flag derived from upstream `[Unique]` ability text, and `public/data/banned.json` stores the 1v1 Constructed banned cards and battlefields.

---

## Tech Stack

- **Vite 8** (vanilla ES modules + CSS)
- **IndexedDB** for local collection and deck persistence
- **Workbox** (`workbox-build`) for PWA service worker & offline caching
- **sharp** (dev-only) for generating perceptual card hashes and images
- **Vitest + jsdom** for deck-engine, UI, and app-flow tests
- **ESLint + Prettier** for linting and formatting
- **GitHub Actions** CI and GitHub Pages deployment via `.github/workflows/ci.yml`

---

## Local Development

Requirements: **Node.js 20+** and npm (CI runs on Node 24).

```bash
# Install dependencies
npm install

# Start dev server
npm run dev

# Build production bundle (also generates sw.js)
npm run build

# Preview production build
npm run preview
```

### Data Scripts

```bash
# Refresh card metadata & image URLs from the upstream dataset
npm run fetch-cards

# Rebuild perceptual visual fingerprints for all cards in public/data/cards.json
npm run build-hashes
```

### Checks

```bash
# Unit, UI, and app-flow tests
npm test

# Watch mode
npm run test:watch

# Lint and formatting
npm run lint
npm run format:check
npm run format

# Matcher benchmark: top-1/top-3/top-5 accuracy over a 200-card sample
npm run benchmark-match
```

---

## Project Structure

```text
├── index.html                    # App shell & 3-tab UI (Scan / Collection / Decks)
├── public/
│   ├── data/
│   │   ├── cards.json            # 1,407 official Riftbound cards
│   │   ├── banned.json           # 1v1 Constructed banned cards & battlefields
│   │   └── card-hashes.json      # Visual fingerprints + Might/Power patches (≈772 KB)
│   └── manifest.json             # PWA manifest
├── scripts/
│   ├── fetch-cards.mjs           # Card database scraper/updater
│   ├── build-card-hashes.mjs     # Perceptual hash + Might/Power patch generator (uses sharp)
│   └── benchmark-match.mjs       # Matcher accuracy benchmark (200 cards)
├── src/
│   ├── main.js                   # App state, camera lifecycle, deck builder UI wiring
│   ├── matcher.js                # Client-side visual descriptor & nearest-neighbor matcher
│   ├── cards.js                  # Card DB loader, rules metadata & manual code parser
│   ├── db.js                     # IndexedDB collection & deck CRUD
│   ├── decks.js                  # Constructed legality, ownership, deck mutations & migration
│   ├── autobuild.js              # Collection-driven owned-first deck suggestions & Legend ranking
│   ├── ui.js                     # Collection, deck builder, editor and scan-result rendering
│   └── style.css                 # Mobile-first dark theme
├── tests/                        # Vitest suites: deck engine, autobuild, UI, app flow
├── docs/                         # Screenshots and social preview image
└── .github/                      # CI workflow, issue forms, PR template, Dependabot, CODEOWNERS
```

---

## Contributing

Contributions are welcome! Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup,
branching, commit style, and pull request expectations. Please also follow the
[Code of Conduct](CODE_OF_CONDUCT.md). For security issues, use
[SECURITY.md](SECURITY.md); for questions, see [SUPPORT.md](SUPPORT.md).

---

## Roadmap

### Near Term

- [ ] **Collection search & filters** — Filter the My Collection tab by name, set, domain, type, and rarity; add a `+` button alongside `−` for quick quantity edits.
- [ ] **Import / export collection** — Backup and restore your collection as JSON or CSV so data isn't tied to a single browser.

### Scanner Improvements

- [ ] **Batch / rapid scan feedback** — Subtle audio chime or haptic vibration (`navigator.vibrate`) when a card is added.
- [ ] **Foil & glare handling** — Benchmark and tune descriptors on real foil/sleeved cards photographed at slight angles.

### Long-term goals

- [ ] **Multiple collection profiles** — Keep separate collections for different players or play groups, with explicit profile switching so card counts are never mixed.
- [ ] **Optional cross-device sync** — Let users sync collections and decks through storage they choose, while keeping local IndexedDB storage and offline use as the default.
- [ ] **Additional play formats** — Explore Draft/Limited support with data-driven rules, without compromising the reliability of the current 1v1 Constructed builder.
- [ ] **Share custom decks** — Share built decks via copied/exportable text and re-import them.
- [ ] **Wishlist / shopping list** — Generate a combined missing-cards list across multiple target decks.
- [ ] **Automated set updates** — Run `fetch-cards` and `build-hashes` via a scheduled GitHub Action whenever new Riftbound sets release.

---

## License

The original code and assets in this repository are licensed under the [MIT License](LICENSE).

Riftbound is a trademark of Riot Games. Riftbound card data, card images, and related trademarks and copyrights belong to Riot Games. Eep is an unofficial fan project, not affiliated with or endorsed by Riot Games.
