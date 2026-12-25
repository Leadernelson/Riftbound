import { describe, it, expect, beforeAll } from 'vitest';
import * as D from '../src/decks.js';
import { buildSuggestedDeck } from '../src/autobuild.js';
import { createTestCardDB, cardByName, normalizeName, clone } from './helpers/carddb.js';

let cardDB;
let legend;
let base;

beforeAll(() => {
  cardDB = createTestCardDB();
  legend = cardByName(cardDB, 'Boy Who Shattered Time');
  base = buildSuggestedDeck(legend, cardDB, [], 'Test Deck');
});

function makeCollectionFromDeck(deck) {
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

describe('deck validation', () => {
  it('accepts a complete suggested deck', () => {
    const v = D.validateDeck(base, cardDB);
    expect(v.status).toBe('legal');
    expect(v.legal).toBe(true);
    expect(v.errors).toEqual([]);
    expect(v.mainCount).toBe(40);
    expect(v.runeCount).toBe(12);
    expect(v.bfCount).toBe(3);
  });

  it('flags 4 copies of a non-unique name as illegal', () => {
    const deck = clone(base);
    const id = Object.keys(deck.mainDeck).find(
      cardId => deck.mainDeck[cardId] >= 2 && !D.isUniqueCard(cardDB.byId.get(cardId), cardDB)
    );
    deck.mainDeck[id] = 4;
    const v = D.validateDeck(deck, cardDB);
    expect(v.status).toBe('illegal');
    expect(v.errors.some(e => /Max 3 copies/.test(e))).toBe(true);
    expect(D.canAddCard(base, cardDB.byId.get(id), cardDB).ok).toBe(false);
  });

  it('flags duplicate Unique cards as illegal and blocks a second copy', () => {
    const deck = clone(base);
    const forge = cardByName(cardDB, 'Forgefire Cape');
    const idsToRemove = Object.keys(deck.mainDeck).slice(0, 2);
    for (const id of idsToRemove) {
      deck.mainDeck[id] -= 1;
      if (deck.mainDeck[id] === 0) delete deck.mainDeck[id];
    }
    deck.mainDeck[forge.id] = 2;
    const v = D.validateDeck(deck, cardDB);
    expect(v.errors.some(e => /Unique/.test(e))).toBe(true);
    const ornnLegend = cardByName(cardDB, 'Fire Below the Mountain');
    const uniqueDeck = D.createEmptyDeck('Unique Test');
    uniqueDeck.legendId = ornnLegend.id;
    expect(D.canAddCard(uniqueDeck, forge, cardDB).ok).toBe(true);
    uniqueDeck.mainDeck[forge.id] = 1;
    const secondCopy = D.canAddCard(uniqueDeck, forge, cardDB);
    expect(secondCopy.ok).toBe(false);
    expect(secondCopy.reason).toMatch(/Unique/);
  });

  it('flags banned cards and battlefields', () => {
    const deck = clone(base);
    const calledShot = cardByName(cardDB, 'Called Shot');
    delete deck.mainDeck[Object.keys(deck.mainDeck)[0]];
    deck.mainDeck[calledShot.id] = 1;
    expect(D.validateDeck(deck, cardDB).errors.some(e => /Banned/.test(e))).toBe(true);

    const bannedBf = cardByName(cardDB, 'Star Spring');
    const bfDeck = clone(base);
    bfDeck.battlefields = [bannedBf.id, base.battlefields[1], base.battlefields[2]];
    expect(D.validateDeck(bfDeck, cardDB).errors.some(e => /Banned Battlefields/.test(e))).toBe(
      true
    );
  });

  it('flags off-domain main cards and runes', () => {
    const offDomain = cardDB.cards.find(
      c =>
        D.isMainDeckCard(c) &&
        !D.isBannedCard(c, cardDB) &&
        !D.isSignatureCard(c) &&
        D.getCardDomains(c).length &&
        D.getCardDomains(c).every(d => !['Fury', 'Mind'].includes(d))
    );
    const deck = clone(base);
    delete deck.mainDeck[Object.keys(deck.mainDeck)[0]];
    deck.mainDeck[offDomain.id] = 1;
    expect(D.validateDeck(deck, cardDB).errors.some(e => /Off-domain cards/.test(e))).toBe(true);
    expect(D.canAddCard({ ...clone(base), mainDeck: {} }, offDomain, cardDB).ok).toBe(false);

    const offRune = cardDB.cards.find(
      c => c.type === 'Rune' && !D.getCardDomains(c).some(d => ['Fury', 'Mind'].includes(d))
    );
    const runeDeck = clone(base);
    runeDeck.runeDeck = { [offRune.id]: 12 };
    expect(D.validateDeck(runeDeck, cardDB).errors.some(e => /Off-domain runes/.test(e))).toBe(
      true
    );
    expect(D.canAddCard({ ...clone(base), runeDeck: {} }, offRune, cardDB).ok).toBe(false);
  });

  it('distinguishes 39-card incomplete from a 41-card illegal deck', () => {
    const shortDeck = clone(base);
    const nonChampionId = Object.keys(shortDeck.mainDeck).find(
      id =>
        normalizeName(cardDB.byId.get(id).name) !==
        normalizeName(cardDB.byId.get(base.chosenChampionId).name)
    );
    shortDeck.mainDeck[nonChampionId] -= 1;
    if (shortDeck.mainDeck[nonChampionId] === 0) delete shortDeck.mainDeck[nonChampionId];
    const shortV = D.validateDeck(shortDeck, cardDB);
    expect(shortV.status).toBe('incomplete');
    expect(shortV.errors).toEqual([]);
    expect(shortV.incomplete).toContain('main');

    const longDeck = clone(base);
    const candidate = cardDB.cards.find(
      c =>
        c.type === 'Unit' &&
        D.isCardLegalForDomains(c, ['Fury', 'Mind']) &&
        !D.isBannedCard(c, cardDB) &&
        !D.isSignatureCard(c) &&
        !Object.keys(longDeck.mainDeck).some(
          id => normalizeName(cardDB.byId.get(id).name) === normalizeName(c.name)
        )
    );
    expect(candidate).toBeTruthy();
    longDeck.mainDeck[candidate.id] = 1;
    const longV = D.validateDeck(longDeck, cardDB);
    expect(longV.status).toBe('illegal');
    expect(longV.errors.some(e => /exactly 40/.test(e))).toBe(true);
  });

  it('requires a matching Chosen Champion that is in the Main Deck', () => {
    const noChampion = clone(base);
    noChampion.chosenChampionId = null;
    const noChampionV = D.validateDeck(noChampion, cardDB);
    expect(noChampionV.status).toBe('incomplete');
    expect(noChampionV.incomplete).toContain('champion');

    const missingCard = clone(base);
    for (const id of Object.keys(missingCard.mainDeck)) {
      if (
        normalizeName(cardDB.byId.get(id).name) ===
        normalizeName(cardDB.byId.get(base.chosenChampionId).name)
      ) {
        delete missingCard.mainDeck[id];
      }
    }
    const missingV = D.validateDeck(missingCard, cardDB);
    expect(missingV.errors.some(e => /Chosen Champion must be in the Main Deck/.test(e))).toBe(
      true
    );

    const wrongChampion = cardDB.cards.find(
      c =>
        D.isChampionUnit(c) &&
        !(c.tags || []).includes('Ekko') &&
        D.isCardLegalForDomains(c, ['Fury', 'Mind'])
    );
    expect(wrongChampion).toBeTruthy();
    const wrongDeck = clone(base);
    wrongDeck.chosenChampionId = wrongChampion.id;
    const wrongV = D.validateDeck(wrongDeck, cardDB);
    expect(wrongV.errors.some(e => /Chosen Champion/.test(e))).toBe(true);
    expect(D.setChosenChampion(clone(base), wrongChampion, cardDB).ok).toBe(false);
  });

  it('enforces Signature matching and the 3-card Signature cap', () => {
    const sigForBase = cardDB.cards.find(
      c =>
        D.isSignatureCard(c) &&
        D.isMainDeckCard(c) &&
        !D.isBannedCard(c, cardDB) &&
        (c.tags || []).includes(D.getChampionTag(legend, cardDB)) &&
        D.isCardLegalForDomains(c, ['Fury', 'Mind'])
    );
    expect(sigForBase).toBeTruthy();
    const otherSig = cardDB.cards.find(
      c =>
        D.isSignatureCard(c) &&
        D.isMainDeckCard(c) &&
        !D.isBannedCard(c, cardDB) &&
        !(c.tags || []).includes(D.getChampionTag(legend, cardDB)) &&
        D.isCardLegalForDomains(c, ['Fury', 'Mind'])
    );
    if (otherSig) {
      const deck = clone(base);
      deck.mainDeck = {};
      expect(D.canAddCard(deck, otherSig, cardDB).ok).toBe(false);
      const illegalDeck = clone(base);
      delete illegalDeck.mainDeck[Object.keys(illegalDeck.mainDeck)[0]];
      illegalDeck.mainDeck[otherSig.id] = 1;
      expect(
        D.validateDeck(illegalDeck, cardDB).errors.some(e => /Signature cards must match/.test(e))
      ).toBe(true);
    }

    const addCount = D.isUniqueCard(sigForBase, cardDB) ? 1 : 3;
    const sigDeck = clone(base);
    let removed = 0;
    for (const id of Object.keys(sigDeck.mainDeck)) {
      if (id === sigDeck.chosenChampionId) continue;
      if (normalizeName(cardDB.byId.get(id).name) === normalizeName(sigForBase.name)) {
        delete sigDeck.mainDeck[id];
        continue;
      }
      while (sigDeck.mainDeck[id] > 0 && removed < addCount) {
        sigDeck.mainDeck[id] -= 1;
        removed += 1;
      }
      if (sigDeck.mainDeck[id] === 0) delete sigDeck.mainDeck[id];
      if (removed >= addCount) break;
    }
    sigDeck.mainDeck[sigForBase.id] = addCount;
    expect(D.validateDeck(sigDeck, cardDB).legal).toBe(true);
    if (addCount === 3) {
      const trimmed = clone(sigDeck);
      const nonChamp = Object.keys(trimmed.mainDeck).find(
        id =>
          id !== trimmed.chosenChampionId &&
          normalizeName(cardDB.byId.get(id).name) !== normalizeName(sigForBase.name)
      );
      trimmed.mainDeck[nonChamp] -= 1;
      if (trimmed.mainDeck[nonChamp] === 0) delete trimmed.mainDeck[nonChamp];
      const res = D.canAddCard(trimmed, sigForBase, cardDB);
      expect(res.ok).toBe(false);
      expect(res.reason).toMatch(/Signature/);
    }
  });

  it('validates the rune deck count and domain', () => {
    const short = clone(base);
    short.runeDeck[Object.keys(short.runeDeck)[0]] -= 1;
    const shortV = D.validateDeck(short, cardDB);
    expect(shortV.status).toBe('incomplete');
    expect(shortV.incomplete).toContain('rune');

    const long = clone(base);
    const runeId = Object.keys(long.runeDeck)[0];
    long.runeDeck[runeId] = 13;
    expect(D.validateDeck(long, cardDB).errors.some(e => /exactly 12/.test(e))).toBe(true);
  });

  it('validates battlefield count, names and banned list', () => {
    const two = clone(base);
    two.battlefields = base.battlefields.slice(0, 2);
    const twoV = D.validateDeck(two, cardDB);
    expect(twoV.status).toBe('incomplete');
    expect(twoV.incomplete).toContain('battlefield');

    const four = clone(base);
    const extra = cardDB.cards.find(
      c =>
        c.type === 'Battlefield' &&
        !D.isBannedCard(c, cardDB) &&
        !base.battlefields.some(
          id => normalizeName(cardDB.byId.get(id).name) === normalizeName(c.name)
        )
    );
    four.battlefields = [...base.battlefields, extra.id];
    expect(D.validateDeck(four, cardDB).errors.some(e => /exactly 3/.test(e))).toBe(true);

    const bf1 = cardDB.byId.get(base.battlefields[0]);
    const sameName = cardDB.cards.find(
      c =>
        c.type === 'Battlefield' &&
        normalizeName(c.name) === normalizeName(bf1.name) &&
        c.id !== bf1.id
    );
    if (sameName) {
      const dup = clone(base);
      dup.battlefields = [bf1.id, sameName.id, base.battlefields[2]];
      expect(D.validateDeck(dup, cardDB).errors.some(e => /different names/.test(e))).toBe(true);
    }
  });
});

describe('deck mutations', () => {
  it('blocks banned cards and set/remove Chosen Champion behavior', () => {
    const deck = D.createEmptyDeck('Mutations');
    deck.legendId = legend.id;
    const banned = cardByName(cardDB, 'Called Shot');
    const bannedRes = D.addCardToDeck(deck, banned, cardDB);
    expect(bannedRes.ok).toBe(false);
    expect(bannedRes.reason).toMatch(/Banned/);

    const champion = D.getChampionCandidates(legend, cardDB, [])[0];
    const res = D.setChosenChampion(deck, champion, cardDB);
    expect(res.ok).toBe(true);
    expect(deck.chosenChampionId).toBe(champion.id);
    expect(deck.mainDeck[champion.id]).toBe(1);
    expect(D.getMainCount(deck)).toBe(1);
    D.removeCardFromDeck(deck, champion, cardDB);
    expect(deck.chosenChampionId).toBeNull();
    expect(D.getMainCount(deck)).toBe(0);
  });

  it('enforces rune, battlefield and main deck caps on add', () => {
    const runeDeck = clone(base);
    runeDeck.runeDeck = {};
    const furyRune = cardDB.cards.find(
      c => c.type === 'Rune' && D.getCardDomains(c).includes('Fury') && !D.isBannedCard(c, cardDB)
    );
    for (let i = 0; i < 12; i++) {
      expect(D.addCardToDeck(runeDeck, furyRune, cardDB).ok).toBe(true);
    }
    const overRune = D.addCardToDeck(runeDeck, furyRune, cardDB);
    expect(overRune.ok).toBe(false);
    expect(overRune.reason).toMatch(/full/);

    const bfDeck = clone(base);
    bfDeck.battlefields = [];
    const bfs = cardDB.cards.filter(c => c.type === 'Battlefield' && !D.isBannedCard(c, cardDB));
    for (let i = 0; i < 3; i++) {
      expect(D.addCardToDeck(bfDeck, bfs[i], cardDB).ok).toBe(true);
    }
    const overBf = D.addCardToDeck(bfDeck, bfs[3], cardDB);
    expect(overBf.ok).toBe(false);
    expect(overBf.reason).toMatch(/full/);

    const filler = cardDB.cards.find(
      c =>
        D.isMainDeckCard(c) &&
        !D.isBannedCard(c, cardDB) &&
        !D.isSignatureCard(c) &&
        D.isCardLegalForDomains(c, ['Fury', 'Mind']) &&
        !Object.keys(base.mainDeck).some(
          id => normalizeName(cardDB.byId.get(id).name) === normalizeName(c.name)
        )
    );
    const fullMain = D.addCardToDeck(clone(base), filler, cardDB);
    expect(fullMain.ok).toBe(false);
    expect(fullMain.reason).toMatch(/full/);
  });
});

describe('ownership and exports', () => {
  it('aggregates owned and missing counts by card name', () => {
    const fullCollection = makeCollectionFromDeck(base);
    const full = D.computeDeckOwnership(base, fullCollection, cardDB);
    expect(full.missingCount).toBe(0);
    expect(full.missingList).toEqual([]);
    expect(full.canBuild).toBe(true);

    const empty = D.computeDeckOwnership(base, [], cardDB);
    expect(empty.missingCount).toBe(56);
    expect(empty.missingList).toHaveLength(24);
    expect(empty.canBuild).toBe(false);
    expect(D.exportMissingText(base, [], cardDB)).toContain('Missing 56 cards');
    expect(D.exportMissingText(base, fullCollection, cardDB)).toContain('You own every card');

    const proxyLegend = D.computeDeckOwnership(
      base,
      [{ ...cardDB.byId.get(base.legendId), count: 1 }],
      cardDB
    );
    expect(proxyLegend.ownedCount).toBe(1);
    expect(proxyLegend.missingCount).toBe(55);
  });

  it('exports readable deck text', () => {
    const text = D.exportDeckText(base, cardDB);
    expect(text).toMatch(/Legend:/);
    expect(text).toMatch(/Chosen Champion:/);
    expect(text).toMatch(/Main Deck \(40\)/);
    expect(text).toMatch(/Rune Deck \(12\)/);
    expect(text).toMatch(/Battlefields \(3\)/);
  });
});

describe('legacy deck migration', () => {
  it('merges printings by name and infers the Chosen Champion', () => {
    const legacy = {
      id: 'legacy-1',
      name: 'Old Deck',
      legendId: legend.id,
      mainDeck: base.mainDeck,
      runeDeck: base.runeDeck,
      battlefields: base.battlefields,
      updatedAt: 1
    };
    const migrated = D.migrateDeck(legacy, cardDB);
    expect('chosenChampionId' in migrated).toBe(true);
    expect(migrated.chosenChampionId).toBeTruthy();
    expect(D.validateDeck(migrated, cardDB).legal).toBe(true);

    const runePrintings = cardDB.cards.filter(
      c => normalizeName(c.name) === normalizeName('Fury Rune')
    );
    expect(runePrintings.length).toBeGreaterThanOrEqual(2);
    const altRunes = {
      id: 'legacy-2',
      name: 'Alt Runes',
      legendId: legend.id,
      chosenChampionId: base.chosenChampionId,
      mainDeck: {},
      runeDeck: { [runePrintings[0].id]: 3, [runePrintings[1].id]: 3 },
      battlefields: []
    };
    const merged = D.migrateDeck(altRunes, cardDB);
    expect(Object.keys(merged.runeDeck)).toHaveLength(1);
    expect(Object.values(merged.runeDeck)[0]).toBe(6);
  });

  it('leaves legacy cards intact and reports missing champion when none can be inferred', () => {
    const noChampion = {
      ...clone(base),
      chosenChampionId: undefined,
      mainDeck: {}
    };
    const migrated = D.migrateDeck(noChampion, cardDB);
    expect(migrated.chosenChampionId).toBeNull();
    expect('chosenChampionId' in migrated).toBe(true);

    const illegalLegacy = {
      id: 'legacy-3',
      name: 'Illegal Legacy',
      legendId: legend.id,
      chosenChampionId: base.chosenChampionId,
      mainDeck: { ...clone(base.mainDeck), [cardByName(cardDB, 'Called Shot').id]: 1 },
      runeDeck: base.runeDeck,
      battlefields: base.battlefields
    };
    const migratedIllegal = D.migrateDeck(illegalLegacy, cardDB);
    expect(D.validateDeck(migratedIllegal, cardDB).status).toBe('illegal');
  });
});
