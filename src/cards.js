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

function normalizeSetCode(raw, knownSets) {
  const s = raw.toLowerCase();
  if (!knownSets || knownSets.has(s)) return s;
  // Common OCR substitutions for set codes (e.g. 0GN -> ogn, UN1 -> unl)
  const fixed = s.replace(/0/g, 'o').replace(/1/g, 'l').replace(/5/g, 's');
  if (knownSets.has(fixed)) return fixed;
  return s;
}

function normalizeNumberDigits(num) {
  // Fix common OCR digit confusions only in digit-like strings (keep trailing 'a' or 'sp'/'t' prefix)
  const lower = num.toLowerCase();
  const m = lower.match(/^(sp|t|r)?([0-9oilsb]+)([a-z]?)$/i);
  if (!m) return lower;
  const prefix = m[1] || '';
  const digits = m[2].replace(/o/g, '0').replace(/[il]/g, '1').replace(/s/g, '5').replace(/b/g, '8');
  const suffix = m[3] || '';
  return `${prefix}${digits}${suffix}`;
}

// Parse OCR text like "OGN · 030/298", "OGN-030/298", "RAD SP1/005", "VEN 189*/166", "OGN 30"
export function parseOcr(text, knownSets = null) {
  const candidates = parseAllOcrCandidates(text, knownSets);
  return candidates.length ? candidates[0] : null;
}

export function parseAllOcrCandidates(text, knownSets = null) {
  if (!text) return [];
  const cleaned = text.replace(/[\r\n]+/g, ' ');
  const re = /([A-Za-z0-9]{3})\s*[·\-•_.:|\s]\s*([A-Za-z0-9]+)(?:\s*(\*)?\s*[\/\\|]?\s*(\d{2,3}))?/g;
  const results = [];
  let m;
  while ((m = re.exec(cleaned)) !== null) {
    const rawSet = m[1];
    const set = normalizeSetCode(rawSet, knownSets);
    if (knownSets && !knownSets.has(set)) continue;
    const rawNum = m[2];
    // Require at least one digit in the card number
    if (!/[0-9oilsb]/i.test(rawNum)) continue;
    const number = normalizeNumberDigits(rawNum);
    const isStar = Boolean(m[3]);
    const setTotal = m[4] ? normalizeNumberDigits(m[4]) : null;
    results.push({ set, number, isStar, setTotal, raw: m[0].trim() });
  }
  // If knownSets was given and nothing matched, allow a fallback regex match
  // only when knownSets wasn't provided (e.g. manual input validation)
  return results;
}

export function findCardByOcr(cardDB, parsed) {
  if (!parsed || !cardDB) return null;
  const set = parsed.set.toLowerCase();
  const num = parsed.number.toLowerCase();
  const total = parsed.setTotal ? parsed.setTotal.toLowerCase() : null;
  const setCards = cardDB.bySet.get(set) || [];
  if (!setCards.length) return null;

  // Build padded version for numeric or numeric+suffix (e.g. "30" -> "030", "20a" -> "020a")
  const numParts = num.match(/^(\d+)([a-z]?)$/);
  const padded = numParts ? `${numParts[1].padStart(3, '0')}${numParts[2]}` : num;

  // 1. Star variant match: e.g. 189-star-166
  if (parsed.isStar && total) {
    const star = cardDB.byCode.get(`${set}-${padded}-star-${total}`) ||
      cardDB.byCode.get(`${set}-${num}-star-${total}`);
    if (star) return star;
  }

  // 2. Exact match with set total: set-number-setTotal
  if (total) {
    const exact = cardDB.byCode.get(`${set}-${padded}-${total}`) ||
      cardDB.byCode.get(`${set}-${num}-${total}`);
    if (exact) return exact;
  }

  // 3. Exact match without set total (e.g. "r01", "r01a", "t04", "sp1-005")
  const exactNoTotal = cardDB.byCode.get(`${set}-${num}`) || cardDB.byCode.get(`${set}-${padded}`);
  if (exactNoTotal) return exactNoTotal;

  // 4. Match card number prefix before '-' (e.g. "030" matches "030-298", "020a" matches "020a-167")
  const exactPrefix = setCards.find(c => {
    const base = c.number.split('-')[0].toLowerCase();
    return base === num || base === padded;
  });
  if (exactPrefix) return exactPrefix;

  // 5. Fallback: SP cards like "sp1" -> "sp1-005"
  return setCards.find(c => {
    const lower = c.number.toLowerCase();
    return lower.startsWith(`${num}-`) || lower.startsWith(`${padded}-`);
  }) || null;
}

export function findCardFromOcrText(cardDB, text) {
  if (!cardDB || !text) return { card: null, parsed: null, matchType: null };
  const knownSets = new Set(cardDB.bySet.keys());

  // 1. Check collector ID across the full text
  const candidates = parseAllOcrCandidates(text, knownSets);
  for (const parsed of candidates) {
    const card = findCardByOcr(cardDB, parsed);
    if (card) return { card, parsed, matchType: 'id' };
  }

  // 2. Check each OCR line individually for a clean card name match
  const lines = text.split(/[\r\n]+/).map(l => l.trim()).filter(l => l.length >= 4);
  for (const line of lines) {
    const byLine = findCardByName(cardDB, line);
    if (byLine) return { card: byLine, parsed: candidates[0] || null, matchType: 'name' };
  }

  // 3. Fallback: check full normalized text for a card name substring
  const byName = findCardByName(cardDB, text);
  if (byName) return { card: byName, parsed: candidates[0] || null, matchType: 'name' };

  return { card: null, parsed: candidates[0] || null, matchType: null };
}

function normalizeName(s) {
  return (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const al = a.length;
  const bl = b.length;
  if (!al) return bl;
  if (!bl) return al;
  let prev = new Uint16Array(bl + 1);
  let curr = new Uint16Array(bl + 1);
  for (let j = 0; j <= bl; j++) prev[j] = j;
  for (let i = 1; i <= al; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= bl; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev; prev = curr; curr = tmp;
  }
  return prev[bl];
}

// Fuzzy match OCR text against card names (preferring standard printings over showcase/alt)
export function findCardByName(cardDB, rawText) {
  const query = normalizeName(rawText);
  if (query.length < 4) return null;

  let bestCard = null;
  let bestScore = 0;

  for (const card of cardDB.cards) {
    const target = normalizeName(card.name);
    if (target.length < 3) continue;

    let score = 0;
    if (query === target) {
      score = 1.0;
    } else if (query.includes(target) && target.length >= 5) {
      score = 0.94;
    } else {
      const maxLen = Math.max(query.length, target.length);
      if (Math.abs(query.length - target.length) > Math.max(4, Math.floor(maxLen * 0.35))) {
        continue;
      }
      const dist = levenshtein(query, target);
      score = 1 - dist / maxLen;
    }

    // Prefer standard printing (e.g. "001-167") over showcase/alt-art on ties
    const isStandard = /^\d+-\d+$/.test(card.number);
    const adjusted = score + (isStandard ? 0.005 : 0);

    if (score >= 0.78 && adjusted > bestScore) {
      bestScore = adjusted;
      bestCard = card;
    }
  }

  return bestCard;
}

export function findCardById(cardDB, id) {
  return cardDB.cards.find(c => c.id === id);
}
