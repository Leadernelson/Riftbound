// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import * as db from '../src/db.js';
import * as D from '../src/decks.js';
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
const input = (el, value) => {
  el.value = value;
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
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
let confirmCalls;
let confirmResult;
let promptCalls;
let legalDeck;
let storedNewDeckId;

beforeAll(async () => {
  installIndexHtml();
  installDialogPolyfill();
  window.localStorage.clear();

  confirmCalls = [];
  confirmResult = true;
  promptCalls = [];
  const confirmFn = message => {
    confirmCalls.push(message);
    return confirmResult;
  };
  const promptFn = (label, value) => {
    promptCalls.push({ label, val: value });
    return value;
  };
  window.confirm = globalThis.confirm = confirmFn;
  window.prompt = globalThis.prompt = promptFn;

  if (!globalThis.indexedDB && window.indexedDB) globalThis.indexedDB = window.indexedDB;
  if (!window.indexedDB && globalThis.indexedDB) window.indexedDB = globalThis.indexedDB;
  if (!globalThis.IDBKeyRange && window.IDBKeyRange) globalThis.IDBKeyRange = window.IDBKeyRange;
  if (!window.IDBKeyRange && globalThis.IDBKeyRange) window.IDBKeyRange = globalThis.IDBKeyRange;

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
  legalDeck = D.createEmptyDeck('ignored');
  Object.assign(
    legalDeck,
    buildSuggestedDeck(
      cardByName(cardDB, 'Boy Who Shattered Time'),
      cardDB,
      [],
      'Legacy Legal Deck'
    )
  );
  const legacyLegal = {
    ...legalDeck,
    id: 'legacy-legal',
    name: 'Legacy Legal Deck',
    updatedAt: 1000
  };
  delete legacyLegal.chosenChampionId;
  const legacyNoChampion = {
    id: 'legacy-nochamp',
    name: 'Legacy Needs Champion',
    legendId: legalDeck.legendId,
    mainDeck: {},
    runeDeck: {},
    battlefields: [],
    updatedAt: 2000
  };
  await db.saveDeck(legacyLegal);
  await db.saveDeck(legacyNoChampion);
  await db.addCardToCollection([], { ...cardDB.byId.get(legalDeck.legendId) });
  await db.addCardToCollection([], { ...cardDB.byId.get(Object.keys(legalDeck.mainDeck)[0]) });

  await import('../src/main.js');
  await waitFor(() => {
    const text = $('#scan-status').textContent;
    return text && !text.startsWith('Loading');
  }, 'init complete');
  await sleep(100);
});

describe('app flow', () => {
  it('migrates legacy IndexedDB decks on open without storing computed fields', async () => {
    const stored = await db.getDecks();
    expect(stored).toHaveLength(2);
    const storedLegal = stored.find(d => d.id === 'legacy-legal');
    const storedEmpty = stored.find(d => d.id === 'legacy-nochamp');
    expect(storedLegal).toBeTruthy();
    expect('chosenChampionId' in storedLegal).toBe(true);
    expect(storedLegal.chosenChampionId).toBeTruthy();
    expect(D.validateDeck(storedLegal, cardDB).legal).toBe(true);
    expect(storedEmpty.chosenChampionId).toBeNull();
    expect('status' in storedLegal).toBe(false);
    expect('legal' in storedLegal).toBe(false);
    expect('errors' in storedLegal).toBe(false);
  });

  it('lists saved decks with live badges and opens Build from collection', () => {
    click($('.nav[data-tab="decks"]'));
    expect(visible($('#decks-list-view'))).toBe(true);
    expect(visible($('#decks-mode-switch'))).toBe(true);
    expect($$('#deck-list .deck-row')).toHaveLength(2);
    const rowA = $$('#deck-list .deck-row').find(r => r.textContent.includes('Legacy Legal Deck'));
    const rowB = $$('#deck-list .deck-row').find(r =>
      r.textContent.includes('Legacy Needs Champion')
    );
    expect(rowA.querySelector('.deck-badge').textContent).toBe('Legal ✓');
    expect(rowB.querySelector('.deck-badge').textContent).toBe('Incomplete');
    expect(rowA.querySelector('.deck-missing').textContent).toContain('missing');
    expect(rowA.querySelector('.deck-thumb').tagName).toBe('IMG');

    click($('#btn-mode-build'));
    expect(visible($('#build-view'))).toBe(true);
    expect(visible($('#decks-list-view'))).toBe(false);
    expect($('#btn-build-back').classList.contains('hidden')).toBe(true);
    expect($$('#build-list .build-option')).toHaveLength(58);
    expect($$('#build-list .build-option')[0].querySelector('.deck-name').textContent).toBe(
      'Boy Who Shattered Time'
    );
    expect($('#build-sub').textContent).toContain('58 of 58');
  });

  it('filters and searches Legends', () => {
    click($('#build-filters [data-filter="owned"]'));
    let rows = $$('#build-list .build-option');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Boy Who Shattered Time');

    click($('#build-filters [data-filter="legal"]'));
    expect($$('#build-list .build-option')).toHaveLength(0);
    expect($('#build-list').textContent).toContain('No Legends match');

    click($('#build-filters [data-filter="all"]'));
    expect($$('#build-list .build-option')).toHaveLength(58);
    input($('#build-search'), 'ekko');
    rows = $$('#build-list .build-option');
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(
      rows.some(r => r.querySelector('.deck-name').textContent === 'Boy Who Shattered Time')
    ).toBe(true);
  });

  it('opens an unsaved proposed deck and edits it with live legality', async () => {
    const ekkoOption = $$('#build-list .build-option').find(
      r => r.querySelector('.deck-name').textContent === 'Boy Who Shattered Time'
    );
    click(ekkoOption);
    expect(visible($('#deck-editor-view'))).toBe(true);
    expect(visible($('#build-view'))).toBe(false);
    expect($('#decks-mode-switch').classList.contains('hidden')).toBe(true);
    expect($('#editor-deck-name').value).toBe('Boy Who Shattered Time');
    expect($('#editor-status-badge').textContent).toBe('Legal ✓');
    expect($('#editor-unsaved').classList.contains('hidden')).toBe(false);
    expect($('#btn-editor-save').disabled).toBe(false);
    expect($('#editor-missing-summary').textContent.startsWith('Missing ')).toBe(true);
    expect($('#editor-errors').classList.contains('hidden')).toBe(true);
    expect($('#editor-banner').classList.contains('hidden')).toBe(true);

    expect(await db.getDecks()).toHaveLength(2);
    const pane = $('#editor-cards-pane');
    expect(pane.textContent).toContain('Legend (1)');
    expect(pane.textContent).toContain('Main Deck (40/40)');
    expect(pane.textContent).toContain('Rune Deck (12/12)');
    expect(pane.textContent).toContain('Battlefields (3/3)');
    expect(pane.querySelector('.champion-row')).toBeTruthy();
    const summary = $('#editor-summary').textContent;
    expect(summary).toContain('40/40');
    expect(summary).toContain('12/12');
    expect(summary).toContain('3/3');

    const mainRow = [...pane.querySelectorAll('.builder-row')].find(
      r =>
        !r.querySelector('.tag-champion') &&
        r.querySelector('.step-count') &&
        r.querySelector('.step-btn.sub')
    );
    expect(mainRow).toBeTruthy();
    const removedName = mainRow.querySelector('.row-name').childNodes[0].textContent.trim();
    click(mainRow.querySelector('.step-btn.sub'));
    expect($('#editor-status-badge').textContent).toBe('Incomplete');
    expect($('#editor-summary').textContent).toContain('39/40');

    click($('#tab-editor-add'));
    expect(visible($('#editor-add-pane'))).toBe(true);
    expect(visible($('#editor-cards-pane'))).toBe(false);
    input($('#browser-search'), removedName);
    const browserRow = [...$$('#browser-list .builder-row')].find(
      r => r.querySelector('.row-name').childNodes[0].textContent.trim() === removedName
    );
    expect(browserRow).toBeTruthy();
    expect(browserRow.querySelector('.step-btn.add').getAttribute('aria-disabled')).toBe('false');
    click(browserRow.querySelector('.step-btn.add'));
    expect($('#editor-status-badge').textContent).toBe('Legal ✓');
    expect($('#editor-summary').textContent).toContain('40/40');
    expect($('#editor-unsaved').classList.contains('hidden')).toBe(false);

    const blockedAdd = $$('#browser-list .step-btn.add').find(
      b => b.getAttribute('aria-disabled') === 'true'
    );
    expect(blockedAdd).toBeTruthy();
    expect(blockedAdd.title.length).toBeGreaterThan(0);
    click(blockedAdd);
    expect($('#editor-notice').textContent).toContain("Can't add");
    expect($('#editor-notice').classList.contains('error')).toBe(true);

    input($('#browser-search'), 'Called Shot');
    expect($$('#browser-list .builder-row')).toHaveLength(0);
    expect($('#browser-list').textContent).toContain('No matching cards');

    click($('#tab-editor-missing'));
    expect(visible($('#editor-missing-pane'))).toBe(true);
    expect($('#editor-missing-pane').textContent).toContain('Missing ');
    expect($('#btn-copy-missing')).toBeTruthy();
    expect($$('#editor-missing-pane .builder-row').length).toBeGreaterThan(0);
    promptCalls.length = 0;
    click($('#btn-copy-missing'));
    await sleep(30);
    expect(promptCalls).toHaveLength(1);
    expect(promptCalls[0].val).toContain('Missing ');

    click($('#tab-editor-cards'));
    expect(visible($('#editor-cards-pane'))).toBe(true);
    expect(visible($('#editor-add-pane'))).toBe(false);
  });

  it('saves explicitly and guards unsaved edits', async () => {
    click($('#btn-editor-save'));
    await waitFor(async () => {
      const stored = await db.getDecks();
      return stored.some(d => d.name === 'Boy Who Shattered Time');
    }, 'deck saved');
    let stored = await db.getDecks();
    expect(stored).toHaveLength(3);
    const savedNew = stored.find(d => d.name === 'Boy Who Shattered Time');
    storedNewDeckId = savedNew.id;
    expect(savedNew.chosenChampionId).toBeTruthy();
    expect(Object.values(savedNew.runeDeck).reduce((a, b) => a + b, 0)).toBe(12);
    expect(savedNew.battlefields).toHaveLength(3);
    expect('legal' in savedNew).toBe(false);
    expect('missingCount' in savedNew).toBe(false);
    expect('errors' in savedNew).toBe(false);
    expect($('#editor-unsaved').classList.contains('hidden')).toBe(true);
    expect($('#btn-editor-save').disabled).toBe(true);
    expect($('#editor-notice').textContent).toContain('Saved — Legal ✓');
    expect($('#editor-status-badge').textContent).toBe('Legal ✓');

    click($('#btn-editor-back'));
    expect(visible($('#decks-list-view'))).toBe(true);
    expect(visible($('#decks-mode-switch'))).toBe(true);
    expect($$('#deck-list .deck-row')).toHaveLength(3);
    expect($$('#deck-list .deck-row')[0].textContent).toContain('Boy Who Shattered Time');

    click($$('#deck-list .deck-row')[0]);
    expect(visible($('#deck-editor-view'))).toBe(true);
    expect($('#btn-editor-save').disabled).toBe(true);
    expect($('#editor-unsaved').classList.contains('hidden')).toBe(true);

    input($('#editor-deck-name'), 'My Ekko');
    expect($('#btn-editor-save').disabled).toBe(false);
    expect($('#editor-unsaved').classList.contains('hidden')).toBe(false);
    confirmCalls.length = 0;
    confirmResult = false;
    click($('#btn-editor-back'));
    expect(confirmCalls).toHaveLength(1);
    expect(confirmCalls[0].toLowerCase()).toContain('unsaved');
    expect(visible($('#deck-editor-view'))).toBe(true);

    confirmResult = true;
    click($('#btn-editor-back'));
    expect(confirmCalls).toHaveLength(2);
    expect(visible($('#decks-list-view'))).toBe(true);
    stored = await db.getDecks();
    expect(stored.find(d => d.id === storedNewDeckId).name).toBe('Boy Who Shattered Time');

    click($$('#deck-list .deck-row')[0]);
    input($('#editor-deck-name'), 'Temp Name');
    confirmCalls.length = 0;
    confirmResult = false;
    click($('.nav[data-tab="scan"]'));
    expect(confirmCalls).toHaveLength(1);
    expect($('#panel-decks').classList.contains('active')).toBe(true);
    confirmResult = true;
    click($('.nav[data-tab="scan"]'));
    expect($('#panel-scan').classList.contains('active')).toBe(true);
    click($('.nav[data-tab="decks"]'));
    expect(visible($('#decks-list-view'))).toBe(true);
  });

  it('deletes a saved deck after confirmation', async () => {
    click($$('#deck-list .deck-row')[0]);
    confirmCalls.length = 0;
    confirmResult = true;
    click($('#btn-editor-delete'));
    await waitFor(async () => (await db.getDecks()).length === 2, 'deck deleted');
    const stored = await db.getDecks();
    expect(stored.some(d => d.id === storedNewDeckId)).toBe(false);
    expect(confirmCalls.some(message => message.includes('Delete'))).toBe(true);
    expect(visible($('#decks-list-view'))).toBe(true);
    expect($$('#deck-list .deck-row')).toHaveLength(2);
  });

  it('prompts for a missing Chosen Champion and saves drafts as Incomplete', async () => {
    const legacyRow = $$('#deck-list .deck-row').find(r =>
      r.textContent.includes('Legacy Needs Champion')
    );
    click(legacyRow);
    expect(visible($('#deck-editor-view'))).toBe(true);
    await sleep(50);
    expect($('#champion-dialog').hasAttribute('open')).toBe(true);
    expect($$('#champion-list .champion-option').length).toBeGreaterThanOrEqual(1);
    expect($('#champion-dialog-sub').textContent).toContain('Ekko');

    click($('#btn-champion-cancel'));
    expect($('#champion-dialog').hasAttribute('open')).toBe(false);
    expect($('#editor-status-badge').textContent).toBe('Incomplete');
    expect($('#editor-banner').classList.contains('hidden')).toBe(false);
    expect($('#editor-notice').textContent).toContain('No Chosen Champion');

    click($('#btn-banner-champion'));
    expect($('#champion-dialog').hasAttribute('open')).toBe(true);
    const firstChampion = $('#champion-list .champion-option');
    const championName = firstChampion.querySelector('.row-name').childNodes[0].textContent.trim();
    click(firstChampion);
    expect($('#champion-dialog').hasAttribute('open')).toBe(false);
    expect($('#editor-cards-pane').textContent).toContain(championName);
    expect($('#editor-banner').classList.contains('hidden')).toBe(true);
    expect($('#editor-status-badge').textContent).toBe('Incomplete');
    expect($('#editor-summary').textContent).toContain('1/40');
    expect($('#editor-unsaved').classList.contains('hidden')).toBe(false);

    click($('#btn-editor-save'));
    await waitFor(async () => {
      const stored = await db.getDecks();
      const saved = stored.find(d => d.id === 'legacy-nochamp');
      return saved && saved.chosenChampionId && Object.keys(saved.mainDeck).length === 1;
    }, 'draft saved');
    expect($('#editor-notice').textContent).toContain('Saved — Incomplete');
    expect($('#editor-status-badge').textContent).toBe('Incomplete');
    expect($('#editor-unsaved').classList.contains('hidden')).toBe(true);
    const stored = await db.getDecks();
    const savedLegacy = stored.find(d => d.id === 'legacy-nochamp');
    expect(savedLegacy.chosenChampionId).toBeTruthy();
    expect(Object.keys(savedLegacy.mainDeck)).toHaveLength(1);
    expect('legal' in savedLegacy).toBe(false);
    expect('errors' in savedLegacy).toBe(false);
  });

  it('offers a rebuild when changing Legend and preserves deck identity while dirty', async () => {
    const legendBefore = $('#editor-cards-pane .builder-row .row-name').textContent.trim();
    click($('#editor-summary [data-slot="legend"]'));
    expect(visible($('#build-view'))).toBe(true);
    expect(visible($('#deck-editor-view'))).toBe(false);
    expect($('#btn-build-back').classList.contains('hidden')).toBe(false);
    expect($('#build-title').textContent).toBe('Change Legend');
    click($('#btn-build-back'));
    expect(visible($('#deck-editor-view'))).toBe(true);
    expect(visible($('#build-view'))).toBe(false);

    click($('#editor-summary [data-slot="legend"]'));
    input($('#build-search'), '');
    const options = $$('#build-list .build-option');
    expect(options).toHaveLength(58);
    confirmCalls.length = 0;
    confirmResult = true;
    click(options[1]);
    expect(confirmCalls).toHaveLength(1);
    expect(confirmCalls[0]).toContain('Rebuild');
    expect(visible($('#deck-editor-view'))).toBe(true);
    expect(visible($('#build-view'))).toBe(false);
    expect($('#editor-deck-name').value).toBe('Legacy Needs Champion');
    expect($('#editor-status-badge').textContent).toBe('Legal ✓');
    expect($('#editor-summary').textContent).toContain('40/40');
    expect($('#editor-summary').textContent).toContain('12/12');
    const legendAfter = $('#editor-cards-pane .builder-row .row-name').textContent.trim();
    expect(legendAfter).not.toBe(legendBefore);
    expect($('#editor-unsaved').classList.contains('hidden')).toBe(false);

    click($('#editor-summary [data-slot="legend"]'));
    confirmResult = false;
    click($$('#build-list .build-option')[2]);
    expect(visible($('#build-view'))).toBe(true);
    click($('#btn-build-back'));
    expect(visible($('#deck-editor-view'))).toBe(true);

    confirmResult = true;
    click($('#btn-editor-back'));
    expect(visible($('#decks-list-view'))).toBe(true);
    const stored = await db.getDecks();
    expect(stored.find(d => d.id === 'legacy-nochamp').name).toBe('Legacy Needs Champion');
    expect(stored.find(d => d.id === 'legacy-legal').name).toBe('Legacy Legal Deck');
  });

  it('copies the deck list text from the editor', async () => {
    const row = $$('#deck-list .deck-row').find(r => r.textContent.includes('Legacy Legal Deck'));
    click(row);
    promptCalls.length = 0;
    click($('#btn-editor-copy'));
    await sleep(30);
    expect(promptCalls).toHaveLength(1);
    expect(promptCalls[0].val).toContain('Main Deck (40)');
    click($('#btn-editor-back'));
  });
});
