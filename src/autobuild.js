// Collection-driven deck proposals (auto-build) for Riftbound.
import {
  MAIN_DECK_SIZE,
  RUNE_DECK_SIZE,
  BATTLEFIELD_COUNT,
  MAX_SIGNATURE_CARDS,
  normalizeCardName,
  getCardDomains,
  isCardLegalForDomains,
  ownershipByName,
  getOwnedCountForCard,
  getUniqueCardsByName,
  isMainDeckCard,
  isSignatureCard,
  isChampionUnit,
  isUniqueCard,
  isBannedCard,
  getChampionTag,
  createEmptyDeck,
  validateDeck,
  computeDeckOwnership
} from './decks.js';

const TYPE_TARGETS = { Unit: 20, Spell: 10, Gear: 10 };
const ENERGY_TARGETS = [2, 4, 7, 8, 7, 5, 4, 3]; // costs 0..7+ (sums to 40)

function energyBucket(card) {
  const e = Number.isFinite(card?.energy) ? Math.round(card.energy) : 0;
  return Math.max(0, Math.min(7, e));
}

function scoreCandidate(cand, state) {
  const typeTarget = TYPE_TARGETS[cand.type] || 10;
  const typeCount = state.typeCounts[cand.type] || 0;
  const typeScore = (typeTarget - typeCount) / typeTarget;
  const eTarget = ENERGY_TARGETS[cand.energy];
  const eCount = state.energyCounts[cand.energy];
  const energyScore = (eTarget - eCount) / eTarget;
  const statsBonus = Math.min(cand.might, 10) * 0.006 + Math.min(cand.power, 10) * 0.003;
  return typeScore * 1.15 + energyScore + statsBonus;
}

function pickBest(candidates, state, ownedStage) {
  let best = null;
  let bestScore = -Infinity;
  for (const cand of candidates) {
    const inDeck = state.nameCounts.get(cand.key) || 0;
    if (ownedStage) {
      if (inDeck >= Math.min(cand.owned, cand.cap)) continue;
    } else if (inDeck >= cand.cap) {
      continue;
    }
    if (cand.signature && state.sigCount >= MAX_SIGNATURE_CARDS) continue;
    if (cand.unique && inDeck >= 1) continue;
    const s = scoreCandidate(cand, state);
    if (
      s > bestScore + 1e-9 ||
      (Math.abs(s - bestScore) <= 1e-9 && best && cand.card.name.localeCompare(best.card.name) < 0)
    ) {
      best = cand;
      bestScore = s;
    }
  }
  return best;
}

/**
 * Build a complete, Constructed-legal deck suggestion for a Legend using the
 * scanned collection: owned copies first (minimum missing), then gaps filled
 * with legal cards using a simple type/energy curve. Always returns a deck.
 */
export function buildSuggestedDeck(legend, cardDB, collection = [], name = null) {
  const deck = createEmptyDeck(name || legend?.name || 'New Deck');
  if (!legend || !cardDB) return deck;
  deck.legendId = legend.id;

  const legendDomains = getCardDomains(legend).filter(d => d && d !== 'Colorless');
  const championTag = getChampionTag(legend, cardDB);
  const ownedMap = ownershipByName(collection);
  const uniqueCards = getUniqueCardsByName(cardDB.cards, collection);

  // Legal Main Deck pool (one representative per card name).
  const candidates = uniqueCards
    .filter(card => {
      if (!isMainDeckCard(card)) return false;
      if (isBannedCard(card, cardDB)) return false;
      if (!isCardLegalForDomains(card, legendDomains)) return false;
      if (isSignatureCard(card)) {
        return Boolean(championTag) && (card.tags || []).includes(championTag);
      }
      return true;
    })
    .map(card => {
      const key = normalizeCardName(card.name);
      return {
        card,
        key,
        type: card.type,
        energy: energyBucket(card),
        might: Number(card.might) || 0,
        power: Number(card.power) || 0,
        owned: ownedMap.get(key) || 0,
        cap: isUniqueCard(card, cardDB) ? 1 : 3,
        signature: isSignatureCard(card),
        unique: isUniqueCard(card, cardDB)
      };
    });

  // 1) Chosen Champion: an owned Champion unit matching the Legend's tag if possible.
  const championCandidates = candidates
    .filter(
      c => isChampionUnit(c.card) && (!championTag || (c.card.tags || []).includes(championTag))
    )
    .sort(
      (a, b) =>
        Number(b.owned > 0) - Number(a.owned > 0) ||
        b.owned - a.owned ||
        a.card.name.localeCompare(b.card.name)
    );
  const chosen = championCandidates[0] || null;

  const state = {
    typeCounts: {},
    energyCounts: new Array(ENERGY_TARGETS.length).fill(0),
    nameCounts: new Map(),
    sigCount: 0
  };
  const addOne = cand => {
    deck.mainDeck[cand.card.id] = (deck.mainDeck[cand.card.id] || 0) + 1;
    state.nameCounts.set(cand.key, (state.nameCounts.get(cand.key) || 0) + 1);
    state.typeCounts[cand.type] = (state.typeCounts[cand.type] || 0) + 1;
    state.energyCounts[cand.energy] += 1;
    if (cand.signature) state.sigCount += 1;
  };

  let mainCount = 0;
  if (chosen) {
    addOne(chosen);
    deck.chosenChampionId = chosen.card.id;
    mainCount = 1;
  }

  // 2) Fill to exactly 40: all owned legal copies first (best curve fit), then suggestions.
  while (mainCount < MAIN_DECK_SIZE) {
    const cand = pickBest(candidates, state, true) || pickBest(candidates, state, false);
    if (!cand) break;
    addOne(cand);
    mainCount += 1;
  }

  // 3) Runes: 6/6 for two-domain Legends, 12 of the single domain otherwise.
  const runeCards = getUniqueCardsByName(
    cardDB.cards.filter(c => c.type === 'Rune' && !isBannedCard(c, cardDB)),
    collection
  );
  const addRunes = (domain, count) => {
    const ownedRune = runeCards.find(
      r => (ownedMap.get(normalizeCardName(r.name)) || 0) > 0 && getCardDomains(r).includes(domain)
    );
    const rune = ownedRune || runeCards.find(r => getCardDomains(r).includes(domain));
    if (rune) deck.runeDeck[rune.id] = (deck.runeDeck[rune.id] || 0) + count;
  };
  const domains = legendDomains.length ? legendDomains : ['Colorless'];
  if (domains.length === 1) {
    addRunes(domains[0], 12);
  } else {
    addRunes(domains[0], 6);
    addRunes(domains[1], 6);
  }

  // 4) Battlefields: three different non-banned names, owned ones first.
  const bfCandidates = uniqueCards
    .filter(
      c =>
        c.type === 'Battlefield' &&
        !isBannedCard(c, cardDB) &&
        isCardLegalForDomains(c, legendDomains)
    )
    .sort((a, b) => {
      const ao = getOwnedCountForCard(a, ownedMap) > 0 ? 1 : 0;
      const bo = getOwnedCountForCard(b, ownedMap) > 0 ? 1 : 0;
      return bo - ao || a.name.localeCompare(b.name);
    });
  deck.battlefields = bfCandidates.slice(0, BATTLEFIELD_COUNT).map(c => c.id);

  return deck;
}

/**
 * Every unique Legend ranked by how few cards are missing from the collection
 * for its auto-proposed legal deck (fully buildable ones first).
 */
export function getLegendOptions(cardDB, collection = []) {
  if (!cardDB) return [];
  const ownedMap = ownershipByName(collection);
  const legends = getUniqueCardsByName(
    cardDB.cards.filter(c => c.type === 'Legend'),
    collection
  );
  const options = legends.map(legend => {
    const deck = buildSuggestedDeck(legend, cardDB, collection, legend.name);
    return {
      legend,
      deck,
      validation: validateDeck(deck, cardDB),
      ownership: computeDeckOwnership(deck, collection, cardDB),
      ownedLegend: getOwnedCountForCard(legend, ownedMap) > 0
    };
  });
  options.sort(
    (a, b) =>
      a.ownership.missingCount - b.ownership.missingCount ||
      Number(b.ownedLegend) - Number(a.ownedLegend) ||
      a.legend.name.localeCompare(b.legend.name)
  );
  return options;
}

function countOwnedSection(section, collection, cardDB) {
  const ownedMap = ownershipByName(collection);
  let owned = 0;
  for (const [id, qty] of Object.entries(section || {})) {
    if (!(qty > 0)) continue;
    const card = cardDB?.byId?.get(id);
    if (!card) continue;
    owned += Math.min(qty, ownedMap.get(normalizeCardName(card.name)) || 0);
  }
  return owned;
}

function countOwnedBattlefields(deck, collection, cardDB) {
  const ownedMap = ownershipByName(collection);
  return (deck?.battlefields || []).filter(id => {
    const card = cardDB?.byId?.get(id);
    return Boolean(card) && (ownedMap.get(normalizeCardName(card.name)) || 0) > 0;
  }).length;
}

export function getCollectionBuildSummary(cardDB, collection = []) {
  if (!cardDB) {
    return { totalCards: 0, ownedLegends: 0, usableMainCards: 0, domains: [] };
  }
  const ownedMap = ownershipByName(collection);
  const legendNames = new Set();
  const mainNames = new Set();
  const domains = new Set();
  let totalCards = 0;

  for (const entry of collection || []) totalCards += entry.count || 1;
  for (const card of cardDB.cards || []) {
    if ((ownedMap.get(normalizeCardName(card.name)) || 0) <= 0) continue;
    if (card.type === 'Legend') legendNames.add(normalizeCardName(card.name));
    if (isMainDeckCard(card) && !isBannedCard(card, cardDB)) {
      mainNames.add(normalizeCardName(card.name));
      for (const domain of getCardDomains(card)) {
        if (domain && domain !== 'Colorless') domains.add(domain);
      }
    }
  }

  return {
    totalCards,
    ownedLegends: legendNames.size,
    usableMainCards: mainNames.size,
    domains: [...domains].sort()
  };
}

function describeFit(opt) {
  const domains = getCardDomains(opt.legend).filter(d => d && d !== 'Colorless');
  const bits = [];
  if (domains.length) bits.push(domains.join(' + '));
  bits.push(`${opt.ownedMain}/${MAIN_DECK_SIZE} main`);
  bits.push(`${opt.ownedRunes}/${RUNE_DECK_SIZE} runes`);
  bits.push(`${opt.ownedBattlefields}/${BATTLEFIELD_COUNT} battlefields`);
  return bits.join(' · ');
}

/**
 * Up to `limit` full deck suggestions chosen for the collection rather than
 * for a specific Legend. Each option uses the same deck shape as
 * buildSuggestedDeck (40 main / 12 runes / 3 battlefields) and includes the
 * Legend, Chosen Champion, and ownership metadata. Returns [] when the
 * collection has no usable main-deck cards (or no card database).
 */
export function getCollectionBuildOptions(cardDB, collection = [], limit = 3) {
  if (!cardDB) return [];
  const summary = getCollectionBuildSummary(cardDB, collection);
  if (summary.usableMainCards === 0) return [];

  const scored = getLegendOptions(cardDB, collection).map(opt => {
    const ownedMain = countOwnedSection(opt.deck.mainDeck, collection, cardDB);
    const ownedRunes = countOwnedSection(opt.deck.runeDeck, collection, cardDB);
    const ownedBattlefields = countOwnedBattlefields(opt.deck, collection, cardDB);
    const enriched = {
      ...opt,
      ownedMain,
      ownedRunes,
      ownedBattlefields,
      ownedCards: opt.ownership.ownedCount
    };
    return { ...enriched, reason: describeFit(enriched) };
  });

  scored.sort(
    (a, b) =>
      b.ownedCards - a.ownedCards ||
      a.ownership.missingCount - b.ownership.missingCount ||
      Number(b.ownedLegend) - Number(a.ownedLegend) ||
      a.legend.name.localeCompare(b.legend.name)
  );

  const top = scored.slice(0, Math.max(0, limit));
  // Guardrail: if the user owns a Legend but none of the best collection fits
  // uses it, keep one slot for the best build that does, so the list always
  // offers a playable option when possible.
  if (limit > 0 && !top.some(o => o.ownedLegend)) {
    const ownedBest = scored.find(o => o.ownedLegend);
    if (ownedBest) top[top.length - 1] = ownedBest;
  }
  return top;
}
