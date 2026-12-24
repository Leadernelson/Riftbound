// Riftbound deck builder logic & legality engine
export const MIN_MAIN_DECK = 40;
export const RUNE_DECK_SIZE = 12;
export const BATTLEFIELD_COUNT = 3;
export const MAX_COPIES_PER_NAME = 3;

export function normalizeCardName(name) {
  return (name || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function getCardDomains(card) {
  if (!card) return [];
  if (Array.isArray(card.domains) && card.domains.length) return card.domains;
  return card.domain ? [card.domain] : [];
}

export function createEmptyDeck(name = 'New Deck') {
  const id = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? `deck-${crypto.randomUUID()}`
    : `deck-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    name,
    legendId: null,
    mainDeck: {},     // cardId -> count
    runeDeck: {},     // cardId -> count
    battlefields: [], // up to 3 distinct cardIds
    updatedAt: Date.now(),
  };
}

export function getDeckDomains(deck, cardDB) {
  if (!deck?.legendId || !cardDB) return [];
  const legend = cardDB.cards.find(c => c.id === deck.legendId);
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

  const scorePrinting = (card) => {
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
    if (!prev || scorePrinting(card) > scorePrinting(prev)) {
      best.set(key, card);
    }
  }
  return [...best.values()];
}

export function applyRuneSplit(deck, domainA, countA, domainB, countB, cardDB, collection = []) {
  if (!deck || !cardDB) return;
  const runes = getUniqueCardsByName(
    cardDB.cards.filter(c => c.type === 'Rune'),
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
  const errors = [];     // True rule violations only (off-domain, > 3 copies)
  const incomplete = []; // Unfinished deck slots
  const byId = new Map((cardDB?.cards || []).map(c => [c.id, c]));

  const legend = deck?.legendId ? byId.get(deck.legendId) : null;
  if (!legend) {
    incomplete.push('legend');
  }
  const legendDomains = getCardDomains(legend).filter(d => d && d !== 'Colorless');

  // Main deck count + copy limit by card name + domain legality
  let mainCount = 0;
  const mainCopiesByName = new Map();
  const offDomainMain = new Set();

  for (const [cardId, count] of Object.entries(deck?.mainDeck || {})) {
    if (count <= 0) continue;
    const card = byId.get(cardId);
    if (!card) continue;
    mainCount += count;
    const nameKey = normalizeCardName(card.name);
    mainCopiesByName.set(nameKey, (mainCopiesByName.get(nameKey) || 0) + count);
    if (legend && !isCardLegalForDomains(card, legendDomains)) {
      offDomainMain.add(card.name);
    }
  }

  if (mainCount < MIN_MAIN_DECK) {
    incomplete.push('main');
  }
  for (const [nameKey, total] of mainCopiesByName) {
    if (total > MAX_COPIES_PER_NAME) {
      errors.push(`Max ${MAX_COPIES_PER_NAME} copies of "${nameKey}" (has ${total})`);
    }
  }
  if (offDomainMain.size > 0) {
    errors.push(`Off-domain: ${[...offDomainMain].slice(0, 3).join(', ')}`);
  }

  // Rune deck count + domain legality
  let runeCount = 0;
  const offDomainRunes = new Set();
  for (const [cardId, count] of Object.entries(deck?.runeDeck || {})) {
    if (count <= 0) continue;
    const card = byId.get(cardId);
    if (!card) continue;
    runeCount += count;
    if (legend && !isCardLegalForDomains(card, legendDomains)) {
      offDomainRunes.add(card.name);
    }
  }

  if (runeCount !== RUNE_DECK_SIZE) {
    incomplete.push('rune');
  }
  if (offDomainRunes.size > 0) {
    errors.push(`Off-domain runes: ${[...offDomainRunes].join(', ')}`);
  }

  // Battlefields
  const uniqueBfs = [...new Set((deck?.battlefields || []).filter(id => byId.has(id)))];
  const bfCount = uniqueBfs.length;
  if (bfCount !== BATTLEFIELD_COUNT) {
    incomplete.push('battlefield');
  }

  return {
    legal: errors.length === 0 && incomplete.length === 0,
    errors,
    incomplete,
    mainCount,
    runeCount,
    bfCount,
    legendDomains,
  };
}

export function computeDeckOwnership(deck, collection, cardDB) {
  const byId = new Map((cardDB?.cards || []).map(c => [c.id, c]));
  const ownedMap = ownershipByName(collection);

  // Aggregate needed copies by normalized card name across Legend + Main + Runes + Battlefields
  const needed = new Map(); // nameKey -> { name, count }
  const addNeed = (cardId, qty) => {
    const card = byId.get(cardId);
    if (!card || qty <= 0) return;
    const key = normalizeCardName(card.name);
    const prev = needed.get(key) || { name: card.name, count: 0 };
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
    const used = Math.min(entry.count, have);
    ownedCount += used;
    totalCount += entry.count;
    if (have < entry.count) {
      missingList.push({ name: entry.name, missing: entry.count - have, have, needed: entry.count });
    }
  }

  const completeness = totalCount > 0 ? Math.round((ownedCount / totalCount) * 100) : 0;
  return {
    ownedCount,
    totalCount,
    missingCount: totalCount - ownedCount,
    completeness,
    missingList,
    canBuild: totalCount > 0 && ownedCount === totalCount,
  };
}

export function exportDeckText(deck, cardDB) {
  const byId = new Map((cardDB?.cards || []).map(c => [c.id, c]));
  const lines = [];
  lines.push(`# ${deck?.name || 'Untitled Deck'}`);
  if (deck?.legendId) {
    const legend = byId.get(deck.legendId);
    if (legend) lines.push(`\nLegend:\n1x ${legend.name} (${legend.set.toUpperCase()} ${legend.number})`);
  }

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
    for (const { card, q } of runeEntries) {
      lines.push(`${q}x ${card.name}`);
    }
  }

  const bfs = (deck?.battlefields || []).map(id => byId.get(id)).filter(Boolean);
  if (bfs.length) {
    lines.push(`\nBattlefields (${bfs.length}):`);
    for (const bf of bfs) lines.push(`1x ${bf.name}`);
  }

  return lines.join('\n');
}
