# Riftbound — Decks I Can Build

A lightweight, offline-first Progressive Web App (PWA) for scanning physical **Riftbound** cards with your phone camera, tracking your collection locally in IndexedDB, and seeing which decks you can build.

**Live app:** https://leadernelson.github.io/Riftbound/

---

## Features

- **Automatic visual card scanner** — Hold a Riftbound card upright inside the `63:88` frame and it matches automatically in milliseconds using precomputed perceptual fingerprints across all **1,407** official card images (no scan button, no OCR, no backend required).
- **Blur & lighting tolerant** — Works offline even with soft phone focus, uneven lighting, or slight framing offset using a combined **256-bit dHash**, brightness-normalized **4×4 RGB color grid**, and **8×8 grayscale NCC** re-ranking.
- **Smart confirmation** — Requires 2 consecutive stable frames before auto-adding (with a 3.5 s duplicate cooldown). If two printings are very close, shows a quick **3-card tap picker** instead of guessing.
- **Camera resilience** — Requests continuous autofocus, supports tap-to-focus, and automatically restarts the camera stream after locking your phone screen.
- **Manual entry fallback** — Add cards by set code and number (e.g. `OGN 30` or `OGN-030/298`).
- **Local collection management** — Stored privately in your browser's IndexedDB with copy counts (`x1`, `x2`, …) and one-tap decrement/remove.
- **Deck matching** — Ranks decks by completeness and highlights which cards are missing.
- **Offline-ready PWA** — Tiny **~20 kB** JS bundle (~7.6 kB gzipped) with Workbox precaching for instant reloads and offline use.

---

## How the Scanner Works

Instead of slow, fragile browser OCR, every card in `public/data/cards.json` is pre-hashed once at build time (`scripts/build-card-hashes.mjs`) into `public/data/card-hashes.json` (**327 KB**):

1. Crops 4% off each edge to ignore rounded outer-border jitter.
2. Computes a **256-bit dHash** (`17×16` grayscale horizontal gradient bits).
3. Computes a **4×4 average RGB color grid** (brightness-normalized at match time).
4. Computes an **8×8 grayscale vector** for fast **Normalized Cross-Correlation (NCC)** re-ranking of the top 30 candidates.

On your phone, each camera frame is cropped to the viewfinder rectangle and matched against all 1,407 entries in plain JavaScript in a few milliseconds.

---

## Tech Stack

- **Vite 5** (vanilla ES modules + CSS)
- **IndexedDB** for local collection persistence
- **Workbox** (`workbox-build`) for PWA service worker & offline caching
- **sharp** (dev-only) for generating perceptual card hashes
- **GitHub Pages** deployment via `.github/workflows/deploy.yml`

---

## Local Development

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
# Refresh card metadata & image URLs from playriftbound.com
npm run fetch-cards

# Rebuild perceptual visual fingerprints for all cards in public/data/cards.json
npm run build-hashes
```

---

## Project Structure

```text
├── index.html                    # App shell & 3-tab UI (Scan / Collection / Decks)
├── public/
│   ├── data/
│   │   ├── cards.json            # 1,407 official Riftbound cards
│   │   └── card-hashes.json      # Precomputed visual fingerprints (327 KB)
│   └── manifest.json             # PWA manifest
├── scripts/
│   ├── fetch-cards.mjs           # Card database scraper/updater
│   └── build-card-hashes.mjs     # Perceptual hash generator (uses sharp)
└── src/
    ├── main.js                   # Camera lifecycle, auto-scan loop, stability gate
    ├── matcher.js                # Client-side visual descriptor & nearest-neighbor matcher
    ├── cards.js                  # Card DB loader & manual code parser
    ├── db.js                     # IndexedDB collection CRUD
    ├── decks.js                  # Deck definitions & completeness ranking
    ├── ui.js                     # Collection, deck, and scan-result rendering
    └── style.css                 # Mobile-first dark theme
```

---

## Roadmap

### Near Term
- [ ] **Real meta deck lists** — Replace the embedded sample decks in `src/decks.js` with live/curated meta decks from `riftdecks.com`.
- [ ] **Full deck legality validation** — Enforce main deck size (40+), rune deck size (12), domain restrictions, and max 3 copies per card name using `cardDB`.
- [ ] **Collection search & filters** — Filter owned cards by name, set, domain, type, and rarity; add `+` button alongside `−` for quick quantity edits.
- [ ] **Import / export collection** — Backup and restore your collection as JSON or CSV so data isn't tied to a single browser.

### Scanner Improvements
- [ ] **Batch / rapid scan feedback** — Subtle audio chime or haptic vibration (`navigator.vibrate`) when a card is added.
- [ ] **Foil & glare handling** — Benchmark and tune descriptors on real foil/sleeved cards photographed at slight angles.
- [ ] **Live deck-detail view** — Tap a deck in the **Decks** tab to inspect owned vs. missing cards with card art and copy counts.

### Longer Term
- [ ] **Custom deck builder** — Create, save, and share your own decks directly inside the app.
- [ ] **Wishlist / shopping list** — Generate a combined missing-cards list across multiple target decks.
- [ ] **Automated set updates** — Run `fetch-cards` and `build-hashes` via a scheduled GitHub Action whenever new Riftbound sets release.

---

## License

Personal fan project for Riftbound TCG collection tracking. Card data and images belong to Riot Games.
