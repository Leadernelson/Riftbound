// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import * as db from '../src/db.js';
import { buildSuggestedDeck } from '../src/autobuild.js';
import { createTestCardDB, cardByName } from './helpers/carddb.js';
import { installIndexHtml, installDialogPolyfill } from './helpers/dom.js';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const click = el => {
  if (!el) throw new Error('click: element missing');
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
};
const visible = el => Boolean(el) && !el.classList.contains('hidden');

async function waitFor(fn, label, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const value = fn();
      if (value) return value;
    } catch {
      // keep polling
    }
    await sleep(20);
  }
  throw new Error(`waitFor timeout: ${label}`);
}

let cardDB;

beforeAll(async () => {
  installIndexHtml();
  installDialogPolyfill();
  window.localStorage.clear();
  window.confirm = () => true;
  window.prompt = () => '';

  vi.stubGlobal('fetch', async url => {
    const value = String(url);
    let file = null;
    if (value.endsWith('data/cards.json')) file = path.join(DATA_DIR, 'cards.json');
    else if (value.endsWith('data/banned.json')) file = path.join(DATA_DIR, 'banned.json');
    else if (value.endsWith('data/card-hashes.json'))
      file = path.join(DATA_DIR, 'card-hashes.json');
    if (!file) return { ok: false, status: 404, statusText: 'Not Found', json: async () => null };
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => JSON.parse(fs.readFileSync(file, 'utf8'))
    };
  });

  cardDB = createTestCardDB();
  await db.openCollectionDB();

  // Seed the full suggested deck for Boy Who Shattered Time, but omit the
  // Legend itself: the collection is rich, yet owns no Legend.
  const legend = cardByName(cardDB, 'Boy Who Shattered Time');
  const deck = buildSuggestedDeck(legend, cardDB, [], 'Auto Build Test');
  const addCard = async (id, qty = 1) => {
    for (let i = 0; i < qty; i += 1) await db.addCardToCollection([], cardDB.byId.get(id));
  };
  for (const [id, qty] of Object.entries(deck.mainDeck)) await addCard(id, qty);
  for (const [id, qty] of Object.entries(deck.runeDeck)) await addCard(id, qty);
  for (const id of deck.battlefields) await addCard(id, 1);

  await import('../src/main.js');
  await waitFor(() => {
    const text = $('#scan-status')?.textContent;
    return text && !text.startsWith('Loading');
  }, 'init complete');
  await sleep(100);
});

describe('recommended builds UI', () => {
  it('opens Recommended by default and flags the suggested Legend as not owned', async () => {
    click($('.nav[data-tab="decks"]'));
    await sleep(50);

    expect(visible($('#auto-build-view'))).toBe(true);
    expect(visible($('#build-view'))).toBe(false);
    expect($('#auto-build-list').textContent).toContain('No Legends owned yet');

    const first = $('#auto-build-list .build-option');
    expect(first).toBeTruthy();
    expect(first.textContent).toContain('Boy Who Shattered Time');
    expect(first.textContent).toContain('Legend not owned');
    expect(first.textContent).toContain('Missing 1');
    expect($('#auto-build-list').textContent).toContain('All Legends');
    expect($('#auto-build-list').textContent).toContain('Scan cards');
  });

  it('can return to all Legends and reopen Recommended', async () => {
    click($('#btn-auto-back'));
    await sleep(30);
    expect(visible($('#build-view'))).toBe(true);
    expect(visible($('#auto-build-view'))).toBe(false);
    expect($$('#build-list .build-option')).toHaveLength(58);

    click($('#btn-auto-build'));
    await sleep(30);
    expect(visible($('#auto-build-view'))).toBe(true);
    expect(visible($('#build-view'))).toBe(false);
  });

  it('opens a recommended deck and reports the missing Legend in the editor', async () => {
    const first = $('#auto-build-list .build-option');
    click(first);
    await sleep(30);

    expect(visible($('#deck-editor-view'))).toBe(true);
    expect($('#editor-deck-name').value).toBe('Boy Who Shattered Time');
    expect($('#editor-status-badge').textContent).toBe('Legal ✓');
    expect($('#editor-missing-summary').textContent).toContain('Missing 1');
    expect($('#editor-notice').textContent).toContain('not owned');
  });

  it('saves a recommended deck from the editor', async () => {
    if (visible($('#deck-editor-view'))) click($('#btn-editor-back'));
    await sleep(30);
    click($('#btn-mode-build'));
    await sleep(30);
    expect(visible($('#auto-build-view'))).toBe(true);

    click($('#auto-build-list .build-option'));
    await sleep(30);
    click($('#btn-editor-save'));
    await waitFor(() => $('#editor-notice')?.textContent?.includes('Saved'), 'save deck');
    click($('#btn-editor-back'));
    await sleep(50);
    expect(visible($('#decks-list-view'))).toBe(true);
    expect($('#deck-list').textContent).toContain('Boy Who Shattered Time');
  });
});
