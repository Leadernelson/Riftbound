import { describe, it, expect, beforeAll } from 'vitest';
import * as D from '../src/decks.js';
import {
  buildSuggestedDeck,
  getCollectionBuildOptions,
  getCollectionBuildSummary,
  getLegendOptions
} from '../src/autobuild.js';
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

function getRecommendedFixtures() {
  const target = emptyOptions.find(o => o.legend.name === 'Boy Who Shattered Time');
  const fullCollection = collectionFromDeck(target.deck);
  return {
    fullCollection,
    noLegendCollection: fullCollection.filter(c => c.type !== 'Legend')
  };
}

describe('recommended collection builds', () => {
  it('ranks suggestions by owned cards and returns the best fits', () => {
    const { fullCollection } = getRecommendedFixtures();
    const recs = getCollectionBuildOptions(cardDB, fullCollection, 3);
    expect(recs).toHaveLength(3);
    expect(recs[0].legend.name).toBe('Boy Who Shattered Time');
    expect(recs[0].ownedLegend).toBe(true);
    expect(recs[0].ownership.missingCount).toBe(0);
    expect(recs[0].ownedCards).toBe(56);
    for (let i = 1; i < recs.length; i++) {
      expect(recs[i - 1].ownedCards).toBeGreaterThanOrEqual(recs[i].ownedCards);
    }
    expect(recs[0].reason).toContain('/40 main');
    expect(recs[0].reason).toContain('/12 runes');
    expect(recs[0].reason).toContain('/3 battlefields');
  });

  it('suggests a Legend when none is owned and flags it as not owned', () => {
    const { noLegendCollection } = getRecommendedFixtures();
    const recs = getCollectionBuildOptions(cardDB, noLegendCollection, 3);
    expect(recs).toHaveLength(3);
    expect(recs[0].legend.name).toBe('Boy Who Shattered Time');
    expect(recs[0].ownedLegend).toBe(false);
    expect(recs[0].ownership.missingCount).toBe(1);
    expect(recs[0].validation.legal).toBe(true);
    expect(recs[0].reason).toContain('40/40 main');
  });

  it('returns no recommendations for an empty collection or one with no main-deck cards', () => {
    expect(getCollectionBuildOptions(cardDB, [])).toEqual([]);
    expect(getCollectionBuildSummary(cardDB, [])).toMatchObject({
      totalCards: 0,
      ownedLegends: 0,
      usableMainCards: 0
    });

    const runesOnly = cardDB.cards
      .filter(c => c.type === 'Rune')
      .slice(0, 3)
      .map(c => ({ ...c, count: 1 }));
    expect(getCollectionBuildOptions(cardDB, runesOnly)).toEqual([]);
    expect(getCollectionBuildSummary(cardDB, runesOnly).usableMainCards).toBe(0);
  });

  it('counts owned Legends and usable main-deck names in the summary', () => {
    const { fullCollection } = getRecommendedFixtures();
    const summary = getCollectionBuildSummary(cardDB, fullCollection);
    expect(summary.ownedLegends).toBe(1);
    expect(summary.usableMainCards).toBeGreaterThan(0);
    expect(summary.totalCards).toBe(fullCollection.reduce((sum, c) => sum + (c.count || 1), 0));
  });

  it('reserves a slot for the best build that uses an owned Legend', () => {
    const ownedLegend = emptyOptions.find(o => o.legend.name === 'Boy Who Shattered Time');
    // Own the Legend but none of its cards, then add three other complete
    // decks (minus their Legends) so their suggestions outrank it.
    const collection = [{ ...ownedLegend.legend, count: 1 }];
    const others = emptyOptions
      .filter(o => o.legend.name !== 'Boy Who Shattered Time')
      .filter(o => {
        const ownDomains = D.getCardDomains(ownedLegend.legend).filter(d => d && d !== 'Colorless');
        const otherDomains = D.getCardDomains(o.legend).filter(d => d && d !== 'Colorless');
        return otherDomains.some(d => !ownDomains.includes(d));
      })
      .slice(0, 3);
    for (const other of others) {
      for (const [id, qty] of Object.entries(other.deck.mainDeck)) {
        const card = cardDB.byId.get(id);
        const existing = collection.find(c => normalizeName(c.name) === normalizeName(card.name));
        if (existing) existing.count += qty;
        else collection.push({ ...card, count: qty });
      }
      for (const [id, qty] of Object.entries(other.deck.runeDeck)) {
        const card = cardDB.byId.get(id);
        const existing = collection.find(c => normalizeName(c.name) === normalizeName(card.name));
        if (existing) existing.count += qty;
        else collection.push({ ...card, count: qty });
      }
      for (const id of other.deck.battlefields) {
        const card = cardDB.byId.get(id);
        const existing = collection.find(c => normalizeName(c.name) === normalizeName(card.name));
        if (existing) existing.count += 1;
        else collection.push({ ...card, count: 1 });
      }
    }

    const ranked = getLegendOptions(cardDB, collection)
      .map(o => ({ ...o, ownedCards: o.ownership.ownedCount }))
      .sort(
        (a, b) =>
          b.ownedCards - a.ownedCards ||
          a.ownership.missingCount - b.ownership.missingCount ||
          Number(b.ownedLegend) - Number(a.ownedLegend) ||
          a.legend.name.localeCompare(b.legend.name)
      );
    expect(ranked.slice(0, 3).every(o => !o.ownedLegend)).toBe(true);

    const recs = getCollectionBuildOptions(cardDB, collection, 3);
    expect(recs).toHaveLength(3);
    const owned = recs.find(o => o.ownedLegend);
    expect(owned).toBeTruthy();
    expect(owned.legend.name).toBe('Boy Who Shattered Time');
  });
});
