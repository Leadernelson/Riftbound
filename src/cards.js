let cached = null;

function normalizeName(name) {
  return (name || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export async function loadCardDB() {
  if (cached) return cached;
  const base =
    (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';
  const [cardsRes, bannedRes] = await Promise.all([
    fetch(`${base}data/cards.json`),
    fetch(`${base}data/banned.json`).catch(() => null)
  ]);
  if (!cardsRes.ok)
    throw new Error(`Failed to load card DB: ${cardsRes.status} ${cardsRes.statusText}`);
  const cards = await cardsRes.json();
  let banned = null;
  if (bannedRes && bannedRes.ok) {
    try {
      banned = await bannedRes.json();
    } catch (_) {
      banned = null;
    }
  }
  cached = buildIndex(cards, banned);
  return cached;
}

export function buildIndex(cards, banned = null) {
  const byId = new Map(); // id -> card
  const byCode = new Map(); // "set-number" -> card
  const bySet = new Map(); // "set" -> card[]
  for (const c of cards) {
    byId.set(c.id, c);
    const key = `${c.set}-${c.number}`.toLowerCase();
    byCode.set(key, c);
    if (!bySet.has(c.set)) bySet.set(c.set, []);
    bySet.get(c.set).push(c);
  }

  // Rules metadata derived once for the whole card database.
  const signatureTags = new Set();
  const uniqueByName = new Set();
  const championTagNames = new Map(); // tag -> Set(card name)
  for (const c of cards) {
    const tags = Array.isArray(c.tags) ? c.tags : [];
    const types = Array.isArray(c.types) ? c.types : [];
    if (types.includes('Signature')) tags.forEach(t => signatureTags.add(t));
    if (c.unique) uniqueByName.add(normalizeName(c.name));
    if (c.type === 'Unit' && types.includes('Champion')) {
      for (const t of tags) {
        if (!championTagNames.has(t)) championTagNames.set(t, new Set());
        championTagNames.get(t).add(normalizeName(c.name));
      }
    }
  }
  const championTagCounts = new Map();
  for (const [tag, names] of championTagNames) championTagCounts.set(tag, names.size);

  const bannedNames = new Set();
  if (banned) {
    for (const n of [...(banned.cards || []), ...(banned.battlefields || [])]) {
      const key = normalizeName(n);
      if (key) bannedNames.add(key);
    }
  }

  return {
    cards,
    byId,
    byCode,
    bySet,
    signatureTags,
    uniqueByName,
    championTagCounts,
    bannedNames,
    bannedUpdated: banned?.updated || null
  };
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
  const digits = m[2]
    .replace(/o/g, '0')
    .replace(/[il]/g, '1')
    .replace(/s/g, '5')
    .replace(/b/g, '8');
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
  const re = /([A-Za-z0-9]{3})\s*[·\-•_.:|\s]\s*([A-Za-z0-9]+)(?:\s*(\*)?\s*[/\\|]?\s*(\d{2,3}))?/g;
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
    const star =
      cardDB.byCode.get(`${set}-${padded}-star-${total}`) ||
      cardDB.byCode.get(`${set}-${num}-star-${total}`);
    if (star) return star;
  }

  // 2. Exact match with set total: set-number-setTotal
  if (total) {
    const exact =
      cardDB.byCode.get(`${set}-${padded}-${total}`) || cardDB.byCode.get(`${set}-${num}-${total}`);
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
  return (
    setCards.find(c => {
      const lower = c.number.toLowerCase();
      return lower.startsWith(`${num}-`) || lower.startsWith(`${padded}-`);
    }) || null
  );
}

export function findCardById(cardDB, id) {
  return cardDB.cards.find(c => c.id === id);
}
