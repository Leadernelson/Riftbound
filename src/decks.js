// Deck definitions (sample / starter meta decks).
// Structure mirrors riftdecks.com: legend, name, archetype, mainDeck (card ids), runeDeck (card ids).
// In v1 these are embedded samples; swap in a riftdecks.com import later.
const SAMPLE_DECKS = [
  {
    id: 'sample-vi',
    legend: 'Vi, Piltover Enforcer',
    name: 'Vi Aggro',
    archetype: 'Fury Order',
    placement: '1st — RAD Postban Skirmish',
    mainDeck: [
      'ogn-030-298', 'ogn-031-298', 'ogn-032-298',
      'sfd-045-200', 'sfd-046-200', 'sfd-047-200',
      'unl-010-219', 'unl-011-219', 'unl-012-219',
      'ven-020-227', 'ven-021-227',
      'rad-005-167', 'rad-006-167', 'rad-007-167',
      'ogn-100-298', 'ogn-101-298', 'ogn-102-298',
      'sfd-100-200', 'sfd-101-200', 'sfd-102-200',
      'unl-060-219', 'unl-061-219', 'unl-062-219',
      'ven-080-227', 'ven-081-227',
      'rad-040-167', 'rad-041-167', 'rad-042-167',
      'ogn-150-298', 'ogn-151-298', 'sfd-150-200',
      'unl-110-219', 'ven-120-227', 'rad-080-167',
    ],
    runeDeck: ['ogn-r1-12', 'ogn-r1-12', 'ogn-r1-12', 'ogn-r1-12', 'sfd-r1-12', 'sfd-r1-12', 'unl-r1-12', 'unl-r1-12', 'ven-r1-12', 'ven-r1-12', 'rad-r1-12', 'rad-r1-12'],
  },
  {
    id: 'sample-sett',
    legend: 'Sett, The Boss',
    name: 'Sett Midrange',
    archetype: 'Body Order',
    placement: 'Top8 — RAD Postban',
    mainDeck: [
      'ogn-200-298', 'ogn-201-298', 'ogn-202-298',
      'sfd-200-200', 'sfd-201-200', 'sfd-202-200',
      'unl-200-219', 'unl-201-219', 'unl-202-219',
      'ven-200-227', 'ven-201-227',
      'rad-200-167', 'rad-201-167', 'rad-202-167',
      'ogn-250-298', 'ogn-251-298', 'sfd-250-200',
      'unl-250-219', 'unl-251-219', 'ven-250-227',
      'rad-250-167', 'rad-251-167', 'ogn-300-298',
      'sfd-300-200', 'unl-300-219', 'ven-300-227',
      'rad-300-167', 'ogn-350-298', 'sfd-350-200',
    ],
    runeDeck: ['ogn-r2-12', 'ogn-r2-12', 'sfd-r2-12', 'sfd-r2-12', 'unl-r2-12', 'unl-r2-12', 'ven-r2-12', 'ven-r2-12', 'rad-r2-12', 'rad-r2-12', 'rad-r2-12', 'rad-r2-12'],
  },
  {
    id: 'sample-leblanc',
    legend: 'LeBlanc, the Deceiver',
    name: 'LeBlanc Control',
    archetype: 'Mind Order',
    placement: 'Top16 — RAD Cash Showdown',
    mainDeck: [
      'ogn-400-298', 'ogn-401-298', 'ogn-402-298',
      'sfd-400-200', 'sfd-401-200', 'sfd-402-200',
      'unl-400-219', 'unl-401-219', 'unl-402-219',
      'ven-400-227', 'ven-401-227',
      'rad-400-167', 'rad-401-167', 'rad-402-167',
    ],
    runeDeck: ['ogn-r3-12', 'ogn-r3-12', 'ogn-r3-12', 'sfd-r3-12', 'sfd-r3-12', 'unl-r3-12', 'unl-r3-12', 'ven-r3-12', 'ven-r3-12', 'rad-r3-12', 'rad-r3-12', 'rad-r3-12'],
  },
];

// Riftbound deck legality constants
const MIN_MAIN_DECK = 40;
const RUNE_DECK_SIZE = 12;
const MAX_COPIES_PER_NAME = 3;

// Count how many copies of each card id the user owns
function ownershipCounts(collection) {
  const counts = new Map();
  for (const c of collection) counts.set(c.id, (counts.get(c.id) || 0) + c.count);
  return counts;
}

export function rankDecksForCollection(collection, cardDB) {
  const own = ownershipCounts(collection);
  const results = [];

  for (const deck of SAMPLE_DECKS) {
    let missingCount = 0;
    const missingCards = [];
    const ownedInDeck = [];

    for (const cardId of deck.mainDeck) {
      const have = own.get(cardId) || 0;
      if (have > 0) ownedInDeck.push(cardId);
      else missingCount++;
    }
    // rune deck: simplified — count owned runes vs needed
    for (const cardId of deck.runeDeck) {
      const have = own.get(cardId) || 0;
      if (have === 0) missingCount++;
    }

    const totalCards = deck.mainDeck.length + deck.runeDeck.length;
    const completeness = totalCards > 0 ? Math.round(((totalCards - missingCount) / totalCards) * 100) : 0;

    results.push({
      ...deck,
      missingCount,
      missingCards,
      ownedCount: ownedInDeck.length,
      totalCards,
      completeness,
      canBuild: missingCount === 0,
    });
  }

  // Sort: can-build first, then completeness desc, then missingCount asc
  results.sort((a, b) => {
    if (a.canBuild !== b.canBuild) return b.canBuild - a.canBuild;
    if (b.completeness !== a.completeness) return b.completeness - a.completeness;
    return a.missingCount - b.missingCount;
  });

  return results;
}

export function validateDeckLegality(mainDeck, runeDeck, legendDomain) {
  const errors = [];
  if (mainDeck.length < MIN_MAIN_DECK) errors.push(`Main deck needs ${MIN_MAIN_DECK}+ cards (has ${mainDeck.length})`);
  if (runeDeck.length !== RUNE_DECK_SIZE) errors.push(`Rune deck must be ${RUNE_DECK_SIZE} cards (has ${runeDeck.length})`);
  // domain check + max copies would need cardDB; kept minimal here
  return { legal: errors.length === 0, errors };
}

export { SAMPLE_DECKS };
