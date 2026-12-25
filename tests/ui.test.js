// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';
import * as D from '../src/decks.js';
import { buildSuggestedDeck, getLegendOptions } from '../src/autobuild.js';
import * as ui from '../src/ui.js';
import { createTestCardDB, cardByName } from './helpers/carddb.js';
import { installIndexHtml } from './helpers/dom.js';

let cardDB;
let coll;
let legalDeck;
let incompleteDeck;
let illegalDeck;
let legend;

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

beforeAll(() => {
  installIndexHtml();
  cardDB = createTestCardDB();
  legend = cardByName(cardDB, 'Boy Who Shattered Time');
  legalDeck = buildSuggestedDeck(legend, cardDB, [], 'Ekko Test');

  coll = [];
  for (const [id, qty] of Object.entries(legalDeck.mainDeck)) {
    coll.push({ ...cardDB.byId.get(id), count: qty });
  }
  for (const [id, qty] of Object.entries(legalDeck.runeDeck)) {
    coll.push({ ...cardDB.byId.get(id), count: qty });
  }
  coll.push({ ...cardDB.byId.get(legalDeck.legendId), count: 1 });
  for (const id of legalDeck.battlefields) coll.push({ ...cardDB.byId.get(id), count: 1 });
  ui.setRefs(cardDB, coll);

  incompleteDeck = D.createEmptyDeck('Half Deck');
  incompleteDeck.legendId = legend.id;

  illegalDeck = JSON.parse(JSON.stringify(legalDeck));
  illegalDeck.name = 'Illegal Deck';
  const banned = cardByName(cardDB, 'Called Shot');
  delete illegalDeck.mainDeck[Object.keys(illegalDeck.mainDeck)[0]];
  illegalDeck.mainDeck[banned.id] = 1;
});

describe('saved deck list', () => {
  it('shows legality badges, ownership stats and opens decks', () => {
    let openedId = null;
    ui.renderDecksList([legalDeck, incompleteDeck, illegalDeck], coll, cardDB, id => {
      openedId = id;
    });
    expect($('#deck-count').textContent).toBe('3 decks');
    const rows = $$('#deck-list .deck-row');
    expect(rows).toHaveLength(3);
    expect(rows[0].querySelector('.deck-badge').textContent).toBe('Legal ✓');
    expect(rows[1].querySelector('.deck-badge').textContent).toBe('Incomplete');
    expect(rows[2].querySelector('.deck-badge').textContent).toBe('Illegal');
    expect(rows[0].querySelector('.deck-owned').textContent).toContain('All 56 cards owned');
    expect(rows[1].querySelector('.deck-owned, .deck-missing')).toBeTruthy();

    click(rows[0]);
    expect(openedId).toBe(legalDeck.id);

    ui.renderDecksList([incompleteDeck], [], cardDB, () => {});
    expect($('#deck-list .deck-missing').textContent).toContain('1 missing (1 unique)');

    ui.renderDecksList([], coll, cardDB, () => {});
    expect($('#deck-list').textContent).toContain('No decks yet');
  });
});

describe('build-from-collection view', () => {
  it('ranks legends, filters and picks an option', () => {
    const opts = getLegendOptions(cardDB, coll);
    ui.renderBuildOptions(opts, { query: '', filter: 'all' }, () => {});
    let rows = $$('#build-list .build-option');
    expect(rows).toHaveLength(58);
    expect(rows[0].querySelector('.deck-name').textContent).toBe('Boy Who Shattered Time');
    expect(rows[0].querySelector('.deck-badge').textContent).toBe('Can build now');
    expect($('#build-sub').textContent).toContain('58 of 58');

    ui.renderBuildOptions(opts, { query: '', filter: 'owned' }, () => {});
    rows = $$('#build-list .build-option');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Boy Who Shattered Time');

    ui.renderBuildOptions(opts, { query: '', filter: 'legal' }, () => {});
    expect($$('#build-list .build-option')).toHaveLength(1);

    ui.renderBuildOptions(opts, { query: 'ekko', filter: 'all' }, () => {});
    rows = $$('#build-list .build-option');
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.some(r => r.textContent.includes('Boy Who Shattered Time'))).toBe(true);

    let picked = null;
    ui.renderBuildOptions(opts, { query: 'ekko', filter: 'all' }, option => {
      picked = option;
    });
    click($('#build-list .build-option'));
    expect(picked).toBeTruthy();
    expect(picked.legend.name).toBe('Boy Who Shattered Time');
  });
});

describe('deck editor summary', () => {
  it('renders legal, incomplete and illegal badges and messages', () => {
    ui.renderDeckEditorSummary(legalDeck, coll, cardDB, { dirty: false });
    expect($('#editor-status-badge').textContent).toBe('Legal ✓');
    expect($('#editor-status-badge').className).toContain('buildable');
    expect($('#editor-unsaved').classList.contains('hidden')).toBe(true);
    expect($('#editor-errors').classList.contains('hidden')).toBe(true);
    expect($('#editor-banner').classList.contains('hidden')).toBe(true);
    expect($('#editor-missing-summary').textContent).toContain('All 56 cards owned');
    expect($$('#editor-summary .slot-chip')).toHaveLength(4);
    const summaryText = $('#editor-summary').textContent;
    expect(summaryText).toContain('40/40');
    expect(summaryText).toContain('12/12');
    expect(summaryText).toContain('3/3');

    ui.renderDeckEditorSummary(incompleteDeck, coll, cardDB, { dirty: true });
    expect($('#editor-status-badge').textContent).toBe('Incomplete');
    expect($('#editor-unsaved').classList.contains('hidden')).toBe(false);
    expect($('#editor-banner').classList.contains('hidden')).toBe(false);
    expect($('#editor-banner').textContent).toContain('Choose Champion');

    ui.renderDeckEditorSummary(illegalDeck, coll, cardDB, { dirty: false });
    expect($('#editor-status-badge').textContent).toBe('Illegal');
    expect($('#editor-errors').classList.contains('hidden')).toBe(false);
    expect($('#editor-errors').textContent).toContain('Banned');
  });
});

describe('decklist rendering', () => {
  it('renders sections, champion highlight, ownership badges and row controls', () => {
    const changes = [];
    let championClicked = false;
    const handlers = {
      onChangeCard: (card, slot, delta) => changes.push({ name: card.name, slot, delta }),
      onJumpToSlot: () => {},
      onChooseChampion: () => {
        championClicked = true;
      }
    };
    ui.renderEditorDecklist(legalDeck, coll, cardDB, handlers);
    const pane = $('#editor-cards-pane');
    expect(pane.textContent).toContain('Legend (1)');
    expect(pane.textContent).toContain('Main Deck (40/40)');
    expect(pane.textContent).toContain('Rune Deck (12/12)');
    expect(pane.textContent).toContain('Battlefields (3/3)');
    expect(pane.querySelectorAll('.champion-row').length).toBeGreaterThanOrEqual(1);
    const bar = pane.querySelector('.champion-bar');
    expect(bar.textContent).toContain('Chosen Champion');
    expect(bar.textContent).toContain(cardDB.byId.get(legalDeck.chosenChampionId).name);
    expect(pane.querySelector('.own-tag.owned')).toBeTruthy();
    click(bar);
    expect(championClicked).toBe(true);

    const subBtn = pane.querySelector('.step-btn.sub');
    click(subBtn);
    expect(changes).toHaveLength(1);
    expect(changes[0].delta).toBe(-1);
  });

  it('renders an empty main deck message', () => {
    ui.renderEditorDecklist(incompleteDeck, coll, cardDB, {
      onChangeCard: () => {},
      onJumpToSlot: () => {},
      onChooseChampion: () => {}
    });
    expect($('#editor-cards-pane').textContent).toContain('No main deck cards yet');
  });
});

describe('card browser', () => {
  it('filters, limits, blocks illegal additions and applies rune splits', () => {
    const changes = [];
    const handlers = {
      onChangeCard: (card, slot, delta) => changes.push({ name: card.name, slot, delta }),
      onBlockedAdd: (card, reason) => changes.push({ blocked: card.name, reason }),
      onShowMore: () => {},
      onRuneSplit: (a, b, c, d) => changes.push({ split: [a, b, c, d] })
    };

    ui.renderCardBrowser(
      legalDeck,
      coll,
      cardDB,
      { type: 'All', query: '', ownedOnly: false, limit: 60 },
      handlers
    );
    let rows = $$('#browser-list .builder-row');
    expect(rows).toHaveLength(60);
    expect($('#browser-list .show-more-btn')).toBeTruthy();
    expect($('#rune-splits').classList.contains('hidden')).toBe(true);
    expect(rows.some(r => r.querySelector('.row-name').textContent.includes('Called Shot'))).toBe(
      false
    );

    ui.renderCardBrowser(
      legalDeck,
      coll,
      cardDB,
      { type: 'Battlefield', query: '', ownedOnly: false, limit: 60 },
      handlers
    );
    rows = $$('#browser-list .builder-row');
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows.every(r => r.querySelector('.row-meta').textContent.startsWith('Battlefield'))
    ).toBe(true);

    ui.renderCardBrowser(
      legalDeck,
      coll,
      cardDB,
      { type: 'Rune', query: '', ownedOnly: false, limit: 60 },
      handlers
    );
    expect($('#rune-splits').classList.contains('hidden')).toBe(false);
    const splitBtns = $$('#rune-splits .rune-split-btn');
    expect(splitBtns).toHaveLength(5);
    click(splitBtns[0]);
    expect(changes.some(c => c.split && c.split[0] === 'Fury' && c.split[1] === 6)).toBe(true);

    rows = $$('#browser-list .builder-row');
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows.every(r => r.querySelector('.step-btn.add').getAttribute('aria-disabled') === 'true')
    ).toBe(true);
    changes.length = 0;
    click(rows[0].querySelector('.step-btn.add'));
    expect(changes).toHaveLength(1);
    expect(changes[0].reason).toMatch(/full/);

    ui.renderCardBrowser(
      legalDeck,
      coll,
      cardDB,
      { type: 'All', query: '', ownedOnly: true, limit: 500 },
      handlers
    );
    expect($$('#browser-list .builder-row').length).toBeGreaterThan(0);

    const someUnit = Object.keys(legalDeck.mainDeck)
      .map(id => cardDB.byId.get(id))
      .find(c => c.type === 'Unit');
    ui.renderCardBrowser(
      legalDeck,
      coll,
      cardDB,
      { type: 'Unit', query: someUnit.name, ownedOnly: false, limit: 60 },
      handlers
    );
    expect(
      $$('#browser-list .builder-row').some(r =>
        r.querySelector('.row-name').textContent.includes(someUnit.name)
      )
    ).toBe(true);

    ui.renderCardBrowser(
      legalDeck,
      coll,
      cardDB,
      { type: 'All', query: 'zzzzzznotacard', ownedOnly: false, limit: 60 },
      handlers
    );
    expect($('#browser-list').textContent).toContain('No matching cards');
  });
});

describe('missing list', () => {
  it('shows complete state, aggregated missing totals and copy action', () => {
    let copied = false;
    ui.renderEditorMissing(legalDeck, coll, cardDB, () => {
      copied = true;
    });
    expect($('#editor-missing-pane').textContent).toContain('You own every card for this deck');
    expect($('#editor-missing-pane').querySelector('.builder-row')).toBeNull();

    ui.renderEditorMissing(legalDeck, [], cardDB, () => {
      copied = true;
    });
    expect($('#editor-missing-pane').querySelector('.missing-headline').textContent).toContain(
      'Missing 56 copies'
    );
    expect($('#editor-missing-pane').textContent).toContain('24 unique cards');
    expect($$('#editor-missing-pane .builder-row')).toHaveLength(24);
    click($('#btn-copy-missing'));
    expect(copied).toBe(true);

    const halfColl = coll.map(entry => ({
      ...entry,
      count: Math.max(0, Math.ceil((entry.count || 1) / 3))
    }));
    ui.renderEditorMissing(legalDeck, halfColl, cardDB, () => {});
    expect($('#editor-missing-pane').textContent).toContain('Missing');
  });
});

describe('champion dialog', () => {
  it('lists matching champion candidates and calls back on pick', () => {
    ui.renderChampionDialog(incompleteDeck, coll, cardDB, () => {});
    let options = $$('#champion-list .champion-option');
    expect(options.length).toBeGreaterThanOrEqual(1);
    expect($('#champion-dialog-sub').textContent).toContain('Ekko');

    let picked = null;
    ui.renderChampionDialog(incompleteDeck, coll, cardDB, card => {
      picked = card;
    });
    click($('#champion-list .champion-option'));
    expect(picked).toBeTruthy();
    expect(picked.name).toBeTruthy();

    ui.renderChampionDialog(legalDeck, coll, cardDB, () => {});
    options = $$('#champion-list .champion-option');
    expect(options.some(o => o.classList.contains('selected'))).toBe(true);
  });
});

describe('collection rendering', () => {
  it('renders owned collection rows', () => {
    ui.renderCollection(coll, cardDB);
    expect($$('#collection-list .collection-row')).toHaveLength(coll.length);
    expect($('#collection-count').textContent).toContain('cards');
  });
});
