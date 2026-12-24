let cached = null;

export async function loadCardDB() {
  if (cached) return cached;
  const base = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';
  const res = await fetch(`${base}data/cards.json`);
  if (!res.ok) throw new Error(`Failed to load card DB: ${res.status} ${res.statusText}`);
  const cards = await res.json();
  cached = buildIndex(cards);
  return cached;
}

function buildIndex(cards) {
  const byCode = new Map(); // "set-number" -> card
  const bySet = new Map();  // "set" -> card[]
  for (const c of cards) {
    const key = `${c.set}-${c.number}`.toLowerCase();
    byCode.set(key, c);
    if (!bySet.has(c.set)) bySet.set(c.set, []);
    bySet.get(c.set).push(c);
  }
  return { cards, byCode, bySet };
}

// Parse OCR text like "OGN · 030/298" or "OGN-030/298" or "OGN 30"
export function parseOcr(text) {
  const m = text.match(/([A-Za-z]{2,4})\s*[·\-•:\s]\s*([A-Za-z0-9]+)\/?(\d*)/i);
  if (!m) return null;
  return {
    set: m[1].toLowerCase(),
    number: m[2],
    setTotal: m[3] || null,
    raw: m[0],
  };
}

export function findCardByOcr(cardDB, parsed) {
  if (!parsed) return null;
  // Exact match: set-number where number includes setTotal if known
  if (parsed.setTotal) {
    const exact = cardDB.byCode.get(`${parsed.set}-${parsed.number}-${parsed.setTotal}`);
    if (exact) return exact;
  }
  // Match set + cardNumber starting with parsed.number (handles "030" vs "030-298")
  const setCards = cardDB.bySet.get(parsed.set) || [];
  const padded = parsed.number.padStart(3, '0');
  const exactNum = setCards.find(c => c.number === parsed.number || c.number === padded);
  if (exactNum) return exactNum;
  // Fallback: startsWith
  return setCards.find(c => c.number.startsWith(parsed.number) || c.number.startsWith(padded));
}

export function findCardById(cardDB, id) {
  return cardDB.cards.find(c => c.id === id);
}
