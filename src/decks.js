// Riftbound deck building: Constructed (1v1) legality, ownership & mutations.
export const MAIN_DECK_SIZE = 40;
export const MIN_MAIN_DECK = 40;
export const RUNE_DECK_SIZE = 12;
export const BATTLEFIELD_COUNT = 3;
export const MAX_COPIES_PER_NAME = 3;
export const MAX_SIGNATURE_CARDS = 3;

export function normalizeCardName(name) {
  return (name || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function getCardDomains(card) {
  if (!card) return [];
  if (Array.isArray(card.domains) && card.domains.length) return card.domains;
  return card.domain ? [card.domain] : [];
}

function hasType(card, label) {
  return Array.isArray(card?.types) && card.types.includes(label);
}

function lookupCard(cardDB, cardId) {
  if (!cardDB || !cardId) return null;
  if (cardDB.byId) return cardDB.byId.get(cardId) || null;
  return (cardDB.cards || []).find(c => c.id === cardId) || null;
}

export function isLegendCard(card) {
  return card?.type === 'Legend';
}
export function isRuneCard(card) {
  return card?.type === 'Rune';
}
export function isBattlefieldCard(card) {
  return card?.type === 'Battlefield';
}
export function isChampionUnit(card) {
  return card?.type === 'Unit' && hasType(card, 'Champion');
}
export function isSignatureCard(card) {
  return hasType(card, 'Signature');
}
export function isMainDeckCard(card) {
  return Boolean(card) && ['Unit', 'Spell', 'Gear'].includes(card.type) && !hasType(card, 'Token');
}

export function isUniqueCard(card, cardDB) {
  if (!card) return false;
  if (card.unique) return true;
  return Boolean(cardDB?.uniqueByName?.has(normalizeCardName(card.name)));
}

export function isBannedCard(card, cardDB) {
  if (!card) return false;
  return Boolean(cardDB?.bannedNames?.has(normalizeCardName(card.name)));
}

// The champion tag identifies a Legend's champion. Riot's card data mixes
// champion tags with regions/tribes (e.g. Hexplosives Expert = Yordle + Ziggs),
// so prefer a tag that owns Signature cards, then the rarest champion tag.
export function getChampionTag(legend, cardDB) {
  if (!legend || !cardDB) return null;
  const tags = (legend.tags || []).filter(Boolean);
  if (!tags.length) return null;
  const sigTags =
    cardDB.signatureTags ||
    new Set((cardDB.cards || []).filter(isSignatureCard).flatMap(c => c.tags || []));
  const sigMatches = tags.filter(t => sigTags.has(t));
  if (sigMatches.length) return sigMatches[0];
  const counts = cardDB.championTagCounts;
  if (counts) {
    let best = null;
    let bestCount = Infinity;
    for (const t of tags) {
      const n = counts.get(t) || 0;
      if (n > 0 && n < bestCount) {
        best = t;
        bestCount = n;
      }
    }
    if (best) return best;
  }
  return tags[0];
}

export function createEmptyDeck(name = 'New Deck') {
  const id =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? `deck-${crypto.randomUUID()}`
      : `deck-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    name,
    legendId: null,
    chosenChampionId: null,
    mainDeck: {}, // cardId -> count (includes the Chosen Champion)
    runeDeck: {}, // cardId -> count
    battlefields: [], // up to 3 distinct-name cardIds
    updatedAt: Date.now()
  };
}

export function getDeckDomains(deck, cardDB) {
  if (!deck?.legendId || !cardDB) return [];
  const legend = lookupCard(cardDB, deck.legendId);
  return getCardDomains(legend).filter(d => d && d !== 'Colorless');
}

export function isCardLegalForDomains(card, legendDomains) {
  if (!card) return false;
  if (!legendDomains || !legendDomains.length) return true;
  const cardDomains = getCardDomains(card);
  if (!cardDomains.length) return true;
  return cardDomains.every(d => d === 'Colorless' || legendDomains.includes(d));
}

export function ownershipByName(collection) {
  const map = new Map();
  for (const entry of collection || []) {
    const key = normalizeCardName(entry.name);
    if (!key) continue;
    map.set(key, (map.get(key) || 0) + (entry.count || 1));
  }
  return map;
}

export function getOwnedCountForCard(card, ownedMap) {
  if (!card || !ownedMap) return 0;
  return ownedMap.get(normalizeCardName(card.name)) || 0;
}

// Pick one representative printing per unique card name (prefer owned ID -> standard ###-### -> first)
export function getUniqueCardsByName(cards, collection = []) {
  const ownedIds = new Set((collection || []).filter(c => (c.count || 1) > 0).map(c => c.id));
  const best = new Map();
  const scorePrinting = card => {
    let s = 0;
    if (ownedIds.has(card.id)) s += 100;
    if (/^\d+-\d+$/.test(card.number)) s += 10;
    if (/^r\d+$/.test(card.number)) s += 10;
    if (!/sp\d/i.test(card.number) && !/star/i.test(card.number)) s += 2;
    return s;
  };
  for (const card of cards || []) {
    const key = normalizeCardName(card.name);
    if (!key) continue;
    const prev = best.get(key);
    if (!prev || scorePrinting(card) > scorePrinting(prev)) best.set(key, card);
  }
  return [...best.values()];
}

export function getMainCount(deck) {
  return Object.values(deck?.mainDeck || {}).reduce((s, n) => s + (n > 0 ? n : 0), 0);
}

export function getRuneCount(deck) {
  return Object.values(deck?.runeDeck || {}).reduce((s, n) => s + (n > 0 ? n : 0), 0);
}

export function getMainCopiesByName(deck, cardDB) {
  const map = new Map();
  for (const [id, qty] of Object.entries(deck?.mainDeck || {})) {
    if (!(qty > 0)) continue;
    const card = lookupCard(cardDB, id);
    if (!card) continue;
    const key = normalizeCardName(card.name);
    map.set(key, (map.get(key) || 0) + qty);
  }
  return map;
}

export function getSignatureCount(deck, cardDB) {
  let total = 0;
  for (const [id, qty] of Object.entries(deck?.mainDeck || {})) {
    if (!(qty > 0)) continue;
    const card = lookupCard(cardDB, id);
    if (card && isSignatureCard(card)) total += qty;
  }
  return total;
}

export function getChampionCandidates(legend, cardDB, collection = []) {
  if (!legend || !cardDB) return [];
  const tag = getChampionTag(legend, cardDB);
  const legendDomains = getCardDomains(legend).filter(d => d && d !== 'Colorless');
  const ownedMap = ownershipByName(collection);
  const pool = (cardDB.cards || []).filter(
    card =>
      isChampionUnit(card) &&
      (!tag || (card.tags || []).includes(tag)) &&
      isCardLegalForDomains(card, legendDomains) &&
      !isBannedCard(card, cardDB)
  );
  return getUniqueCardsByName(pool, collection).sort(
    (a, b) =>
      getOwnedCountForCard(b, ownedMap) - getOwnedCountForCard(a, ownedMap) ||
      a.name.localeCompare(b.name)
  );
}

export function canAddCard(deck, card, cardDB) {
  if (!deck || !card) return { ok: false, slot: null, reason: 'Invalid card' };
  let slot = null;
  if (card.type === 'Rune') slot = 'rune';
  else if (card.type === 'Battlefield') slot = 'battlefield';
  else if (['Unit', 'Spell', 'Gear'].includes(card.type)) slot = 'main';
  if (!slot) return { ok: false, slot: null, reason: 'This card type cannot be added to a deck' };

  if (isBannedCard(card, cardDB)) return { ok: false, slot, reason: 'Banned in Constructed' };

  const legend = lookupCard(cardDB, deck.legendId);
  if (!legend) return { ok: false, slot, reason: 'Pick a Legend first' };
  const legendDomains = getCardDomains(legend).filter(d => d && d !== 'Colorless');
  if (slot !== 'battlefield' && !isCardLegalForDomains(card, legendDomains)) {
    return { ok: false, slot, reason: `Not in ${legend.name}'s domains` };
  }

  if (slot === 'main') {
    if (!isMainDeckCard(card)) return { ok: false, slot, reason: 'Not a Main Deck card' };
    const championTag = getChampionTag(legend, cardDB);
    if (isSignatureCard(card)) {
      if (championTag && !(card.tags || []).includes(championTag)) {
        return { ok: false, slot, reason: `Signature card must match ${championTag}` };
      }
      if (getSignatureCount(deck, cardDB) >= MAX_SIGNATURE_CARDS) {
        return { ok: false, slot, reason: `Max ${MAX_SIGNATURE_CARDS} Signature cards per deck` };
      }
    }
    const key = normalizeCardName(card.name);
    const copies = getMainCopiesByName(deck, cardDB).get(key) || 0;
    if (isUniqueCard(card, cardDB) && copies >= 1) {
      return { ok: false, slot, reason: `Unique — max 1 copy of ${card.name}` };
    }
    if (copies >= MAX_COPIES_PER_NAME) {
      return { ok: false, slot, reason: `Max ${MAX_COPIES_PER_NAME} copies of ${card.name}` };
    }
    if (getMainCount(deck) >= MAIN_DECK_SIZE) {
      return { ok: false, slot, reason: `Main Deck is full (${MAIN_DECK_SIZE})` };
    }
    return { ok: true, slot };
  }

  if (slot === 'rune') {
    if (getRuneCount(deck) >= RUNE_DECK_SIZE) {
      return { ok: false, slot, reason: `Rune Deck is full (${RUNE_DECK_SIZE})` };
    }
    return { ok: true, slot };
  }

  // Battlefield
  const bfs = deck.battlefields || [];
  const key = normalizeCardName(card.name);
  if (bfs.some(id => normalizeCardName(lookupCard(cardDB, id)?.name) === key)) {
    return { ok: false, slot, reason: 'Battlefields must have different names' };
  }
  if (bfs.length >= BATTLEFIELD_COUNT) {
    return { ok: false, slot, reason: `Battlefields is full (${BATTLEFIELD_COUNT})` };
  }
  return { ok: true, slot };
}

function findEntryIdByName(section, card, cardDB) {
  if (!section) return null;
  const key = normalizeCardName(card.name);
  return (
    Object.keys(section).find(
      id => section[id] > 0 && normalizeCardName(lookupCard(cardDB, id)?.name) === key
    ) || null
  );
}

export function addCardToDeck(deck, card, cardDB) {
  const res = canAddCard(deck, card, cardDB);
  if (!res.ok) return res;
  if (res.slot === 'main') {
    deck.mainDeck = deck.mainDeck || {};
    // Reuse any existing printing with the same name (counts are by name).
    const targetId = findEntryIdByName(deck.mainDeck, card, cardDB) || card.id;
    deck.mainDeck[targetId] = (deck.mainDeck[targetId] || 0) + 1;
  } else if (res.slot === 'rune') {
    deck.runeDeck = deck.runeDeck || {};
    const targetId = findEntryIdByName(deck.runeDeck, card, cardDB) || card.id;
    deck.runeDeck[targetId] = (deck.runeDeck[targetId] || 0) + 1;
  } else if (res.slot === 'battlefield') {
    deck.battlefields = deck.battlefields || [];
    deck.battlefields.push(card.id);
  }
  return res;
}

export function removeCardFromDeck(deck, card, cardDB) {
  if (!deck || !card) return;
  if (card.type === 'Rune') {
    deck.runeDeck = deck.runeDeck || {};
    const id =
      (deck.runeDeck[card.id] > 0 ? card.id : null) ||
      findEntryIdByName(deck.runeDeck, card, cardDB);
    if (!id) return;
    if (deck.runeDeck[id] <= 1) delete deck.runeDeck[id];
    else deck.runeDeck[id] -= 1;
    return;
  }
  if (card.type === 'Battlefield') {
    const key = normalizeCardName(card.name);
    deck.battlefields = (deck.battlefields || []).filter(
      id => id !== card.id && normalizeCardName(lookupCard(cardDB, id)?.name) !== key
    );
    return;
  }
  deck.mainDeck = deck.mainDeck || {};
  const id =
    (deck.mainDeck[card.id] > 0 ? card.id : null) || findEntryIdByName(deck.mainDeck, card, cardDB);
  if (!id) return;
  if (deck.mainDeck[id] <= 1) delete deck.mainDeck[id];
  else deck.mainDeck[id] -= 1;
  // Dropping the last copy of the Chosen Champion un-sets the champion
  // (incomplete deck) instead of leaving a dangling illegal reference.
  if (deck.chosenChampionId) {
    const chosen = lookupCard(cardDB, deck.chosenChampionId);
    const key = normalizeCardName(card.name);
    if (chosen && normalizeCardName(chosen.name) === key) {
      const left = getMainCopiesByName(deck, cardDB).get(key) || 0;
      if (left === 0) deck.chosenChampionId = null;
    }
  }
}

export function setChosenChampion(deck, card, cardDB) {
  if (!deck || !card) return { ok: false, reason: 'Invalid card' };
  const legend = lookupCard(cardDB, deck.legendId);
  if (!legend) return { ok: false, reason: 'Pick a Legend first' };
  if (!isChampionUnit(card))
    return { ok: false, reason: 'Chosen Champion must be a Champion unit' };
  const tag = getChampionTag(legend, cardDB);
  if (tag && !(card.tags || []).includes(tag)) {
    return { ok: false, reason: `Chosen Champion must be a ${tag} Champion unit` };
  }
  if (isBannedCard(card, cardDB)) return { ok: false, reason: 'Banned in Constructed' };

  const key = normalizeCardName(card.name);
  const copies = getMainCopiesByName(deck, cardDB).get(key) || 0;
  if (copies === 0) {
    const res = addCardToDeck(deck, card, cardDB);
    if (!res.ok) return res;
    deck.chosenChampionId = card.id;
    return { ok: true };
  }
  // Point to the printing already in the deck when possible.
  const existingId = Object.keys(deck.mainDeck || {}).find(id => {
    const c = lookupCard(cardDB, id);
    return c && normalizeCardName(c.name) === key && deck.mainDeck[id] > 0;
  });
  deck.chosenChampionId = existingId || card.id;
  return { ok: true };
}

export function applyRuneSplit(deck, domainA, countA, domainB, countB, cardDB, collection = []) {
  if (!deck || !cardDB) return;
  const runes = getUniqueCardsByName(
    (cardDB.cards || []).filter(c => c.type === 'Rune' && !isBannedCard(c, cardDB)),
    collection
  );
  const next = {};
  const addDomain = (domain, count) => {
    if (!domain || count <= 0) return;
    const match = runes.find(r => getCardDomains(r).includes(domain));
    if (match) next[match.id] = (next[match.id] || 0) + count;
  };
  addDomain(domainA, countA);
  addDomain(domainB, countB);
  deck.runeDeck = next;
}

export function validateDeck(deck, cardDB) {
  const errors = []; // Rule violations -> Illegal
  const incomplete = []; // Unfinished slots -> Incomplete
  const byId = cardDB?.byId || new Map((cardDB?.cards || []).map(c => [c.id, c]));

  const legend = deck?.legendId ? byId.get(deck.legendId) : null;
  const legendDomains = getCardDomains(legend).filter(d => d && d !== 'Colorless');
  const championTag = getChampionTag(legend, cardDB);

  if (!legend || legend.type !== 'Legend') incomplete.push('legend');

  // --- Chosen Champion ---
  const chosen = deck?.chosenChampionId ? byId.get(deck.chosenChampionId) : null;
  if (!deck?.chosenChampionId) {
    incomplete.push('champion');
  } else if (!chosen) {
    errors.push('Chosen Champion is not a valid card');
  } else {
    if (!isChampionUnit(chosen)) errors.push('Chosen Champion must be a Champion unit');
    else if (legend && championTag && !(chosen.tags || []).includes(championTag)) {
      errors.push(`Chosen Champion must be a ${championTag} Champion unit`);
    }
  }

  // --- Main Deck ---
  let mainCount = 0;
  let signatureTotal = 0;
  const mainByName = new Map(); // nameKey -> { name, count, unique }
  const offDomainMain = new Set();
  const bannedMain = new Set();
  const badSignatures = new Set();
  const badMainTypes = new Set();

  for (const [cardId, count] of Object.entries(deck?.mainDeck || {})) {
    if (!(count > 0)) continue;
    const card = byId.get(cardId);
    if (!card) {
      errors.push('Unknown card in Main Deck');
      continue;
    }
    mainCount += count;
    if (!isMainDeckCard(card)) badMainTypes.add(card.name);
    const key = normalizeCardName(card.name);
    const entry = mainByName.get(key) || { name: card.name, count: 0, unique: false };
    entry.count += count;
    entry.unique = entry.unique || isUniqueCard(card, cardDB);
    mainByName.set(key, entry);
    if (legend && !isCardLegalForDomains(card, legendDomains)) offDomainMain.add(card.name);
    if (isBannedCard(card, cardDB)) bannedMain.add(card.name);
    if (isSignatureCard(card)) {
      signatureTotal += count;
      if (championTag && !(card.tags || []).includes(championTag)) badSignatures.add(card.name);
    }
  }

  if (mainCount < MAIN_DECK_SIZE) incomplete.push('main');
  else if (mainCount > MAIN_DECK_SIZE)
    errors.push(`Main Deck has ${mainCount} cards (exactly ${MAIN_DECK_SIZE} required)`);
  for (const entry of mainByName.values()) {
    if (entry.count > MAX_COPIES_PER_NAME) {
      errors.push(`Max ${MAX_COPIES_PER_NAME} copies of "${entry.name}" (has ${entry.count})`);
    }
    if (entry.unique && entry.count > 1) {
      errors.push(`"${entry.name}" is Unique — max 1 copy (has ${entry.count})`);
    }
  }
  if (signatureTotal > MAX_SIGNATURE_CARDS) {
    errors.push(`Max ${MAX_SIGNATURE_CARDS} Signature cards in total (has ${signatureTotal})`);
  }
  if (badSignatures.size)
    errors.push(
      `Signature cards must match the Legend's champion: ${[...badSignatures].join(', ')}`
    );
  if (offDomainMain.size) errors.push(`Off-domain cards: ${[...offDomainMain].join(', ')}`);
  if (bannedMain.size) errors.push(`Banned in Constructed: ${[...bannedMain].join(', ')}`);
  if (badMainTypes.size) errors.push(`Cannot be in the Main Deck: ${[...badMainTypes].join(', ')}`);

  if (chosen && chosen.type) {
    const chosenKey = normalizeCardName(chosen.name);
    if (!(mainByName.get(chosenKey)?.count > 0)) {
      errors.push('Chosen Champion must be in the Main Deck');
    }
  }

  // --- Rune Deck ---
  let runeCount = 0;
  const offDomainRunes = new Set();
  const badRunes = new Set();
  for (const [cardId, count] of Object.entries(deck?.runeDeck || {})) {
    if (!(count > 0)) continue;
    const card = byId.get(cardId);
    if (!card) {
      errors.push('Unknown card in Rune Deck');
      continue;
    }
    runeCount += count;
    if (card.type !== 'Rune') badRunes.add(card.name);
    if (legend && !isCardLegalForDomains(card, legendDomains)) offDomainRunes.add(card.name);
  }
  if (runeCount < RUNE_DECK_SIZE) incomplete.push('rune');
  else if (runeCount > RUNE_DECK_SIZE)
    errors.push(`Rune Deck has ${runeCount} runes (must be exactly ${RUNE_DECK_SIZE})`);
  if (offDomainRunes.size) errors.push(`Off-domain runes: ${[...offDomainRunes].join(', ')}`);
  if (badRunes.size) errors.push(`Not Runes: ${[...badRunes].join(', ')}`);

  // --- Battlefields ---
  let bfCount = 0;
  const bfNameCounts = new Map();
  const bannedBfs = new Set();
  const badBfs = new Set();
  for (const id of deck?.battlefields || []) {
    const card = byId.get(id);
    if (!card) continue;
    bfCount += 1;
    if (card.type !== 'Battlefield') badBfs.add(card.name);
    if (isBannedCard(card, cardDB)) bannedBfs.add(card.name);
    const key = normalizeCardName(card.name);
    const entry = bfNameCounts.get(key) || { name: card.name, count: 0 };
    entry.count += 1;
    bfNameCounts.set(key, entry);
  }
  if (bfCount < BATTLEFIELD_COUNT) incomplete.push('battlefield');
  else if (bfCount > BATTLEFIELD_COUNT)
    errors.push(`Battlefields has ${bfCount} cards (must be exactly ${BATTLEFIELD_COUNT})`);
  const dupBfs = [...bfNameCounts.values()].filter(e => e.count > 1).map(e => e.name);
  if (dupBfs.length) errors.push(`Battlefields must have different names: ${dupBfs.join(', ')}`);
  if (bannedBfs.size) errors.push(`Banned Battlefields: ${[...bannedBfs].join(', ')}`);
  if (badBfs.size) errors.push(`Not Battlefields: ${[...badBfs].join(', ')}`);

  const status = errors.length ? 'illegal' : incomplete.length ? 'incomplete' : 'legal';
  return {
    legal: status === 'legal',
    status,
    errors,
    incomplete,
    mainCount,
    runeCount,
    bfCount,
    legendDomains,
    championTag
  };
}

export function computeDeckOwnership(deck, collection, cardDB) {
  const byId = cardDB?.byId || new Map((cardDB?.cards || []).map(c => [c.id, c]));
  const ownedMap = ownershipByName(collection);
  const needed = new Map(); // nameKey -> { name, count, card }

  const addNeed = (cardId, qty) => {
    const card = byId.get(cardId);
    if (!card || qty <= 0) return;
    const key = normalizeCardName(card.name);
    const prev = needed.get(key) || { name: card.name, count: 0, card };
    prev.count += qty;
    needed.set(key, prev);
  };
  if (deck?.legendId) addNeed(deck.legendId, 1);
  for (const [id, qty] of Object.entries(deck?.mainDeck || {})) addNeed(id, qty);
  for (const [id, qty] of Object.entries(deck?.runeDeck || {})) addNeed(id, qty);
  for (const id of deck?.battlefields || []) addNeed(id, 1);

  let ownedCount = 0;
  let totalCount = 0;
  const missingList = [];
  for (const [key, entry] of needed) {
    const have = ownedMap.get(key) || 0;
    ownedCount += Math.min(entry.count, have);
    totalCount += entry.count;
    if (have < entry.count) {
      missingList.push({
        name: entry.name,
        cardId: entry.card.id,
        image: entry.card.image,
        needed: entry.count,
        have,
        missing: entry.count - have
      });
    }
  }
  missingList.sort((a, b) => b.missing - a.missing || a.name.localeCompare(b.name));
  return {
    ownedCount,
    totalCount,
    missingCount: totalCount - ownedCount,
    completeness: totalCount > 0 ? Math.round((ownedCount / totalCount) * 100) : 0,
    missingList,
    canBuild: totalCount > 0 && ownedCount === totalCount
  };
}

function mergeByName(section, cardDB) {
  const merged = {};
  const idByName = new Map();
  for (const [id, qty] of Object.entries(section || {})) {
    if (!(qty > 0)) continue;
    const card = lookupCard(cardDB, id);
    const key = card ? normalizeCardName(card.name) : id;
    const targetId = idByName.get(key) || id;
    if (!idByName.has(key)) idByName.set(key, targetId);
    merged[targetId] = (merged[targetId] || 0) + qty;
  }
  return merged;
}

// Bring legacy deck records (pre-2026 redo) into the new shape and infer the
// Chosen Champion from the main deck when possible. Never deletes cards.
export function migrateDeck(deck, cardDB) {
  const next = {
    ...deck,
    mainDeck: mergeByName(deck?.mainDeck, cardDB),
    runeDeck: mergeByName(deck?.runeDeck, cardDB),
    battlefields: [...(deck?.battlefields || [])],
    chosenChampionId: deck?.chosenChampionId || null
  };
  if (next.legendId && !next.chosenChampionId && cardDB) {
    const legend = lookupCard(cardDB, next.legendId);
    if (legend) {
      const tag = getChampionTag(legend, cardDB);
      let bestId = null;
      let bestCount = 0;
      for (const [id, qty] of Object.entries(next.mainDeck)) {
        if (!(qty > 0)) continue;
        const card = lookupCard(cardDB, id);
        if (!card || !isChampionUnit(card)) continue;
        if (tag && !(card.tags || []).includes(tag)) continue;
        if (qty > bestCount) {
          bestId = id;
          bestCount = qty;
        }
      }
      if (bestId) next.chosenChampionId = bestId;
    }
  }
  return next;
}

export function exportDeckText(deck, cardDB) {
  const byId = cardDB?.byId || new Map((cardDB?.cards || []).map(c => [c.id, c]));
  const lines = [`# ${deck?.name || 'Untitled Deck'}`];
  const legend = deck?.legendId ? byId.get(deck.legendId) : null;
  if (legend)
    lines.push(`\nLegend:\n1x ${legend.name} (${legend.set.toUpperCase()} ${legend.number})`);
  const chosen = deck?.chosenChampionId ? byId.get(deck.chosenChampionId) : null;
  if (chosen)
    lines.push(
      `\nChosen Champion:\n1x ${chosen.name} (${chosen.set.toUpperCase()} ${chosen.number})`
    );

  const mainEntries = Object.entries(deck?.mainDeck || {})
    .filter(([, q]) => q > 0)
    .map(([id, q]) => ({ card: byId.get(id), q }))
    .filter(e => e.card)
    .sort((a, b) => a.card.name.localeCompare(b.card.name));
  if (mainEntries.length) {
    const total = mainEntries.reduce((s, e) => s + e.q, 0);
    lines.push(`\nMain Deck (${total}):`);
    for (const { card, q } of mainEntries) {
      lines.push(`${q}x ${card.name} (${card.set.toUpperCase()} ${card.number})`);
    }
  }

  const runeEntries = Object.entries(deck?.runeDeck || {})
    .filter(([, q]) => q > 0)
    .map(([id, q]) => ({ card: byId.get(id), q }))
    .filter(e => e.card)
    .sort((a, b) => a.card.name.localeCompare(b.card.name));
  if (runeEntries.length) {
    const total = runeEntries.reduce((s, e) => s + e.q, 0);
    lines.push(`\nRune Deck (${total}):`);
    for (const { card, q } of runeEntries) lines.push(`${q}x ${card.name}`);
  }

  const bfs = (deck?.battlefields || []).map(id => byId.get(id)).filter(Boolean);
  if (bfs.length) {
    lines.push(`\nBattlefields (${bfs.length}):`);
    for (const bf of bfs) lines.push(`1x ${bf.name}`);
  }
  return lines.join('\n');
}

export function exportMissingText(deck, collection, cardDB) {
  const own = computeDeckOwnership(deck, collection, cardDB);
  if (!own.missingList.length) return `You own every card for ${deck?.name || 'this deck'}!`;
  const lines = [
    `Missing ${own.missingCount} ${own.missingCount === 1 ? 'card' : 'cards'} for ${deck?.name || 'Untitled Deck'}:`
  ];
  for (const m of own.missingList) {
    lines.push(`${m.missing}x ${m.name} (have ${m.have} of ${m.needed})`);
  }
  return lines.join('\n');
}
