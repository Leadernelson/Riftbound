import { describe, it, expect, beforeAll } from 'vitest';
import * as D from '../src/decks.js';
import { buildSuggestedDeck, getLegendOptions } from '../src/autobuild.js';
import { createTestCardDB, normalizeName } from './helpers/carddb.js';

let cardDB;
let emptyOptions;
let universe;
let universeOptions;

function collectionFromDeck(deck) {
  const coll = [];
  const add = (id, count) => {
    const card = cardDB.byId.get(id);
    const existing = coll.find(x => normalizeName(x.name) === normalizeName(card.name));
    if (existing) existing.count += count;
    else coll.push({ ...card, count });
  };
  add(deck.legendId, 1);
  for (const [id, qty] of Object.entries(deck.mainDeck)) add(id, qty);
  for (const [id, qty] of Object.entries(deck.runeDeck)) add(id, qty);
  for (const id of deck.battlefields) add(id, 1);
  return coll;
}

beforeAll(() => {
  cardDB = createTestCardDB();
  universe = cardDB.cards
    .filter(
      c =>
        ['Unit', 'Spell', 'Gear', 'Rune', 'Battlefield', 'Legend'].includes(c.type) &&
        !(c.types || []).includes('Token') &&
        !cardDB.bannedNames.has(normalizeName(c.name))
    )
    .map(c => ({ ...c, count: 5 }));
  emptyOptions = getLegendOptions(cardDB, []);
  universeOptions = getLegendOptions(cardDB, universe);
});

describe('Legend options', () => {
  it('returns every unique Legend ranked by fewest missing cards', () => {
    expect(emptyOptions).toHaveLength(58);
    for (let i = 1; i < universeOptions.length; i++) {
      expect(universeOptions[i - 1].ownership.missingCount).toBeLessThanOrEqual(
        universeOptions[i].ownership.missingCount
      );
    }
  });

  it('produces a legal, complete, non-banned suggestion for every Legend on an empty collection', () => {
    const failures = [];
    for (const option of emptyOptions) {
      const deck = option.deck;
      const v = option.validation;
      const label = option.legend.name;
      if (!v.legal) failures.push(`${label}: illegal ${v.errors.join('; ')}`);
      if (v.mainCount !== 40) failures.push(`${label}: main ${v.mainCount}`);
      if (v.runeCount !== 12) failures.push(`${label}: runes ${v.runeCount}`);
      if (v.bfCount !== 3) failures.push(`${label}: battlefields ${v.bfCount}`);
      if (!deck.chosenChampionId) failures.push(`${label}: no chosen champion`);
      if (!v.championTag) failures.push(`${label}: no champion tag`);
      if (option.ownership.missingCount !== 56) {
        failures.push(`${label}: missing ${option.ownership.missingCount}`);
      }
      const chosen = cardDB.byId.get(deck.chosenChampionId);
      const mainNames = new Set(
        Object.keys(deck.mainDeck).map(id => normalizeName(cardDB.byId.get(id).name))
      );
      if (!chosen || !mainNames.has(normalizeName(chosen.name))) {
        failures.push(`${label}: champion not in main deck`);
      }
      for (const id of [
        ...Object.keys(deck.mainDeck),
        ...Object.keys(deck.runeDeck),
        ...deck.battlefields
      ]) {
        if (cardDB.bannedNames.has(normalizeName(cardDB.byId.get(id)?.name))) {
          failures.push(`${label}: banned card in suggestion`);
        }
      }
      const bfNames = deck.battlefields.map(id => normalizeName(cardDB.byId.get(id).name));
      if (new Set(bfNames).size !== bfNames.length) {
        failures.push(`${label}: duplicate battlefield names`);
      }
      const domains = v.legendDomains;
      if (!domains.length || domains.length > 2) failures.push(`${label}: bad domains ${domains}`);
      const runeByDomain = {};
      for (const [id, qty] of Object.entries(deck.runeDeck)) {
        for (const d of D.getCardDomains(cardDB.byId.get(id))) {
          runeByDomain[d] = (runeByDomain[d] || 0) + qty;
        }
      }
      for (const d of Object.keys(runeByDomain)) {
        if (!domains.includes(d)) failures.push(`${label}: off-domain rune ${d}`);
      }
      if (domains.length === 2) {
        if (runeByDomain[domains[0]] !== 6 || runeByDomain[domains[1]] !== 6) {
          failures.push(`${label}: rune split ${JSON.stringify(runeByDomain)}`);
        }
      } else if (runeByDomain[domains[0]] !== 12) {
        failures.push(`${label}: single-domain runes ${JSON.stringify(runeByDomain)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('marks every Legend buildable with zero missing cards when the collection is complete', () => {
    expect(universeOptions.every(o => o.validation.legal)).toBe(true);
    expect(universeOptions.every(o => o.ownedLegend)).toBe(true);
    const notComplete = universeOptions.filter(o => o.ownership.missingCount !== 0);
    expect(notComplete.map(o => `${o.legend.name}:${o.ownership.missingCount}`)).toEqual([]);
  });
});

describe('owned-first deck proposals', () => {
  it('uses only the cards of a complete target collection', () => {
    const target = emptyOptions.find(o => o.legend.name === 'Boy Who Shattered Time');
    const collection = collectionFromDeck(target.deck);
    const rebuilt = buildSuggestedDeck(target.legend, cardDB, collection);
    expect(D.validateDeck(rebuilt, cardDB).legal).toBe(true);
    expect(D.computeDeckOwnership(rebuilt, collection, cardDB).missingCount).toBe(0);

    const options = getLegendOptions(cardDB, collection);
    expect(options[0].legend.name).toBe('Boy Who Shattered Time');
    expect(options[0].ownedLegend).toBe(true);
    expect(options[0].ownership.missingCount).toBe(0);
  });

  it('maximizes owned copies before filling missing cards', () => {
    const target = emptyOptions.find(o => o.legend.name === 'Boy Who Shattered Time');
    const oneEach = collectionFromDeck(target.deck).map(entry => ({ ...entry, count: 1 }));
    const deck = buildSuggestedDeck(target.legend, cardDB, oneEach);
    expect(D.validateDeck(deck, cardDB).legal).toBe(true);
    const ownership = D.computeDeckOwnership(deck, oneEach, cardDB);

    const mainNames = new Set(
      Object.keys(target.deck.mainDeck).map(id => normalizeName(cardDB.byId.get(id).name))
    );
    const runeNames = new Set(
      Object.keys(target.deck.runeDeck).map(id => normalizeName(cardDB.byId.get(id).name))
    );
    const expectedOwned = 1 + Math.min(40, mainNames.size) + Math.min(12, runeNames.size) + 3;
    expect(ownership.ownedCount).toBe(expectedOwned);
    expect(ownership.missingCount).toBe(56 - expectedOwned);
  });

  it('prefers owned rune and battlefield printings', () => {
    const target = emptyOptions.find(o => o.legend.name === 'Boy Who Shattered Time');
    const furyRunes = cardDB.cards.filter(
      c => c.type === 'Rune' && D.getCardDomains(c).includes('Fury') && !D.isBannedCard(c, cardDB)
    );
    const chosenRune = furyRunes[furyRunes.length - 1];
    const battlefields = cardDB.cards.filter(
      c => c.type === 'Battlefield' && !D.isBannedCard(c, cardDB)
    );
    const chosenBattlefields = battlefields.slice(-3);
    const collection = [
      { ...chosenRune, count: 1 },
      ...chosenBattlefields.map(c => ({ ...c, count: 1 }))
    ];
    const deck = buildSuggestedDeck(target.legend, cardDB, collection);
    expect(Object.keys(deck.runeDeck)).toContain(chosenRune.id);
    for (const bf of chosenBattlefields) {
      expect(deck.battlefields).toContain(bf.id);
    }
  });
});
