# Architecture

Eep is a static, offline-first PWA. There is no backend.

## Data flow

- `src/cards.js` loads `public/data/cards.json` and `public/data/banned.json` into a normalized in-memory card index (`cardDB`) with `byId` and `byCode` maps.
- `src/matcher.js` loads `public/data/card-hashes.json` and builds visual descriptors used by the scanner.
- `src/db.js` stores collection counts and saved decks in IndexedDB (`riftbound-collection`, schema v2).
- `src/decks.js` validates 1v1 Constructed legality and manages content-only decks.
- `src/autobuild.js` builds legal decks from the owned collection.
- `src/ui.js` renders collection, deck list, editor, browser, and scanner suggestions.
- `src/main.js` wires camera capture, review flow, tabs, and persistence.

## IndexedDB schema

- Store `collection`: `{ id, ...card, count }`.
- Store `decks`: `{ id, name, legendId, chosenChampionId, mainDeck, runeDeck, battlefields, updatedAt }`.
- Decks store only card IDs and counts; legality and ownership are recomputed live from `cardDB` and collection.

## Matcher pipeline

1. Capture a frozen frame and compute a best crop.
2. Compute a frame descriptor (dHash, color grid, grayscale vector) after gray-world and glare clamping.
3. Read Power/Might from printed number patches when possible.
4. Restrict candidates by confirmed Domain/Power/Might facts.
5. Rank the fact bucket by visual similarity.

## Service worker

- `vite.config.js` generates `dist/sw.js` with Workbox.
- App shell and assets are precached; `card-hashes.json` is excluded from precache and cached at runtime.
- The client prompts before reloading on a new service worker.
