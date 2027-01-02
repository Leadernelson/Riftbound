// Versioned deck export/import and share links.
// Decks remain content-only: legality/ownership are never embedded or trusted
// on import, and every imported deck gets a new ID.

import { createEmptyDeck } from './decks.js';

export const DECK_FORMAT = 'eep-deck';
export const DECK_VERSION = 1;
export const DECKS_FORMAT = 'eep-decks';
export const DECKS_VERSION = 1;

function byIdMap(cardDB) {
  return cardDB?.byId || new Map((cardDB?.cards || []).map(c => [c.id, c]));
}

function cardCode(card) {
  return card ? `${card.set}-${card.number}`.toLowerCase() : null;
}

function normalizeQty(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function sectionEntries(section, byId) {
  return Object.entries(section || {})
    .filter(([, qty]) => Number(qty) > 0)
    .map(([id, qty]) => {
      const card = byId.get(id);
      return {
        id,
        code: card ? cardCode(card) : null,
        qty: normalizeQty(qty) || 1
      };
    });
}

export function exportDeckJSON(deck, cardDB) {
  const byId = byIdMap(cardDB);
  const legend = deck?.legendId ? byId.get(deck.legendId) : null;
  const chosen = deck?.chosenChampionId ? byId.get(deck.chosenChampionId) : null;
  return {
    format: DECK_FORMAT,
    version: DECK_VERSION,
    name: deck?.name || 'Untitled Deck',
    legendId: deck?.legendId || null,
    legendCode: legend ? cardCode(legend) : null,
    chosenChampionId: deck?.chosenChampionId || null,
    chosenChampionCode: chosen ? cardCode(chosen) : null,
    mainDeck: sectionEntries(deck?.mainDeck, byId),
    runeDeck: sectionEntries(deck?.runeDeck, byId),
    battlefields: (deck?.battlefields || []).map(id => {
      const card = byId.get(id);
      return { id, code: card ? cardCode(card) : null };
    }),
    updatedAt: deck?.updatedAt || Date.now()
  };
}

export function exportDecksJSON(decks, cardDB) {
  return {
    format: DECKS_FORMAT,
    version: DECKS_VERSION,
    exportedAt: new Date().toISOString(),
    decks: (decks || []).map(deck => exportDeckJSON(deck, cardDB))
  };
}

function resolveRef(ref, byId, byCode) {
  if (!ref) return null;
  if (typeof ref === 'object') {
    const id = ref.id ? String(ref.id) : null;
    if (id && byId.has(id)) return byId.get(id);
    const code = ref.code ? String(ref.code).toLowerCase() : null;
    if (code && byCode?.has(code)) return byCode.get(code);
    return null;
  }
  const text = String(ref).trim();
  if (byId.has(text)) return byId.get(text);
  const code = text.toLowerCase();
  return byCode?.has(code) ? byCode.get(code) : null;
}

function resolveSection(value, byId, byCode, label, errors) {
  const source = Array.isArray(value)
    ? value
    : Object.entries(value || {}).map(([id, qty]) => ({ id, qty }));
  const out = {};
  for (const ref of source) {
    if (!ref || typeof ref !== 'object') {
      errors.push(`${label}: invalid entry`);
      continue;
    }
    const qty = normalizeQty(ref.qty ?? ref.count);
    if (qty == null) {
      errors.push(`${label}: quantity must be a positive integer`);
      continue;
    }
    const card = resolveRef(ref, byId, byCode);
    if (!card) {
      errors.push(`${label}: unknown card ${ref.id || ref.code || ''}`);
      continue;
    }
    out[card.id] = (out[card.id] || 0) + qty;
  }
  return out;
}

function parseDeckObject(data, cardDB) {
  if (!data || typeof data !== 'object') {
    return { ok: false, errors: ['Deck is not an object'], warnings: [], unresolved: [] };
  }
  if (data.format && data.format !== DECK_FORMAT) {
    return {
      ok: false,
      errors: [`Not a deck export (${data.format})`],
      warnings: [],
      unresolved: []
    };
  }
  if (data.version != null && data.version > DECK_VERSION) {
    return {
      ok: false,
      errors: [`Unsupported deck version ${data.version}`],
      warnings: [],
      unresolved: []
    };
  }
  const byId = byIdMap(cardDB);
  const byCode = cardDB?.byCode;
  const errors = [];
  const warnings = [];
  const unresolved = [];

  const legend = resolveRef(data.legendId ?? data.legendCode, byId, byCode);
  const chosen = resolveRef(data.chosenChampionId ?? data.chosenChampionCode, byId, byCode);
  if (!legend) errors.push('Legend is missing or unknown');
  if (data.chosenChampionId || data.chosenChampionCode) {
    if (!chosen) errors.push('Chosen Champion is missing or unknown');
  }

  const mainDeck = resolveSection(data.mainDeck, byId, byCode, 'Main Deck', errors);
  const runeDeck = resolveSection(data.runeDeck, byId, byCode, 'Rune Deck', errors);

  const battlefields = [];
  for (const ref of data.battlefields || []) {
    const card = resolveRef(ref, byId, byCode);
    if (!card) {
      errors.push(`Battlefields: unknown card ${ref?.id || ref?.code || ''}`);
      continue;
    }
    if (!battlefields.includes(card.id)) battlefields.push(card.id);
  }

  if (errors.length) {
    return { ok: false, errors, warnings, unresolved };
  }

  const deck = {
    ...createEmptyDeck(data.name || 'Untitled Deck'),
    name: data.name || 'Untitled Deck',
    legendId: legend?.id || null,
    chosenChampionId: chosen?.id || null,
    mainDeck,
    runeDeck,
    battlefields,
    updatedAt: Date.now()
  };
  return { ok: true, deck, warnings, unresolved };
}

export function parseDeckExport(text, cardDB) {
  let data;
  try {
    data = JSON.parse(String(text || ''));
  } catch (e) {
    return { ok: false, errors: [`Invalid JSON: ${e.message}`], warnings: [], unresolved: [] };
  }
  return parseDeckObject(data, cardDB);
}

export function parseDecksJSON(text, cardDB) {
  let data;
  try {
    data = JSON.parse(String(text || ''));
  } catch (e) {
    return { ok: false, decks: [], errors: [`Invalid JSON: ${e.message}`], warnings: [] };
  }
  const list = Array.isArray(data) ? data : data && Array.isArray(data.decks) ? data.decks : null;
  if (!list) {
    return {
      ok: false,
      decks: [],
      errors: ['Expected a deck list or { decks: [...] }'],
      warnings: []
    };
  }
  const decks = [];
  const errors = [];
  const warnings = [];
  for (const item of list) {
    const parsed = parseDeckObject(item, cardDB);
    if (parsed.ok) decks.push(parsed.deck);
    else errors.push(...parsed.errors);
    warnings.push(...parsed.warnings);
  }
  return {
    ok: decks.length > 0 && errors.length === 0,
    decks,
    errors,
    warnings
  };
}

export function buildDeckShareURL(deck, cardDB, base) {
  const payload = encodeURIComponent(JSON.stringify(exportDeckJSON(deck, cardDB)));
  const fallbackBase =
    base ||
    (typeof location !== 'undefined' && location.origin
      ? location.origin + (import.meta.env?.BASE_URL || '/')
      : '');
  return `${fallbackBase.replace(/\/?$/, '/')}#deck=${payload}`;
}

export function readDeckFromHash(hash, cardDB) {
  const match = String(hash || '').match(/[#&]deck=([^&]*)/);
  if (!match)
    return { ok: false, errors: ['No deck found in that link'], warnings: [], unresolved: [] };
  try {
    return parseDeckExport(decodeURIComponent(match[1]), cardDB);
  } catch (e) {
    return { ok: false, errors: [e.message], warnings: [], unresolved: [] };
  }
}
