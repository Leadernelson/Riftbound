// Collection backup/restore and CSV import/export.
// JSON is the canonical format; CSV is a convenience for spreadsheets and
// trusted round-trips. Unknown/retired cards are skipped with warnings rather
// than silently changing counts.

export const COLLECTION_FORMAT = 'eep-collection';
export const COLLECTION_VERSION = 1;
export const BACKUP_FORMAT = 'eep-backup';
export const BACKUP_VERSION = 1;
export const CSV_HEADER = ['id', 'name', 'set', 'number', 'count'];

const FORMULA_PREFIX = /^[=+\-@]/;

function isPositiveInt(value) {
  return Number.isInteger(value) && value > 0;
}

export function normalizeCount(value) {
  const n = Number(value);
  return isPositiveInt(n) ? n : null;
}

function normalizeName(name) {
  return (name || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function csvCell(value) {
  let text = String(value ?? '');
  // Spreadsheet formula guard: quote-export prefixed values stay inert.
  if (FORMULA_PREFIX.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

function cleanCsvValue(value) {
  const text = String(value ?? '');
  // Undo the export-side formula guard for values that still look like formulas.
  return text.length > 1 && text[0] === "'" && FORMULA_PREFIX.test(text.slice(1))
    ? text.slice(1)
    : text;
}

// Minimal RFC4180-ish CSV parser: quoted fields, escaped quotes, CRLF/LF.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const input = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter(r => r.some(cell => cell !== ''));
}

export function serializeCollection(collection) {
  const cards = (collection || []).map(entry => {
    const { count = 1, ...card } = entry || {};
    return { ...card, count: normalizeCount(count) || 1 };
  });
  return {
    format: COLLECTION_FORMAT,
    version: COLLECTION_VERSION,
    exportedAt: new Date().toISOString(),
    cards
  };
}

export function serializeCollectionCSV(collection) {
  const rows = [CSV_HEADER];
  for (const entry of collection || []) {
    rows.push([entry.id, entry.name, entry.set, entry.number, normalizeCount(entry.count) || 1]);
  }
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function resolveCollectionCard(entry, cardDB) {
  if (!entry || !cardDB) return null;
  const id = entry.id ? String(entry.id) : null;
  if (id && cardDB.byId?.has(id)) return cardDB.byId.get(id);

  const set = entry.set ? String(entry.set).toLowerCase() : '';
  const number = entry.number ? String(entry.number).toLowerCase() : '';
  const code = set && number ? `${set}-${number}` : null;
  if (code && cardDB.byCode?.has(code)) return cardDB.byCode.get(code);

  if (entry.name) {
    const key = normalizeName(entry.name);
    const matches = (cardDB.cards || []).filter(c => normalizeName(c.name) === key);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1 && set && number) {
      const specific = matches.find(
        c => String(c.set).toLowerCase() === set && String(c.number).toLowerCase() === number
      );
      if (specific) return specific;
    }
  }
  return null;
}

function entriesFromPayload(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.cards)) return data.cards;
  if (data && data.collection && Array.isArray(data.collection.cards)) return data.collection.cards;
  if (data && data.collection && Array.isArray(data.collection)) return data.collection;
  return null;
}

export function parseCollectionExport(text, cardDB) {
  const input = String(text || '').trim();
  if (!input) return { ok: false, collection: [], warnings: [], errors: ['File is empty'] };

  let cards;
  let version = null;

  if (input.startsWith('{') || input.startsWith('[')) {
    let source;
    try {
      source = JSON.parse(input);
    } catch (e) {
      return { ok: false, collection: [], warnings: [], errors: [`Invalid JSON: ${e.message}`] };
    }
    if (source && source.format === BACKUP_FORMAT) {
      if (source.version != null && source.version > BACKUP_VERSION)
        return {
          ok: false,
          collection: [],
          warnings: [],
          errors: [`Unsupported backup version ${source.version}`]
        };
      if (source.collection && typeof source.collection === 'object') {
        if (Array.isArray(source.collection.cards)) cards = source.collection.cards;
        else if (Array.isArray(source.collection)) cards = source.collection;
      } else {
        cards = null;
      }
      if (!cards)
        return { ok: false, collection: [], warnings: [], errors: ['Backup has no collection'] };
    } else if (source && source.format && source.format !== COLLECTION_FORMAT) {
      return {
        ok: false,
        collection: [],
        warnings: [],
        errors: [`Not a collection export (${source.format})`]
      };
    } else {
      cards = entriesFromPayload(source);
    }
    if (source && source.version != null) version = source.version;
    if (version != null && version > COLLECTION_VERSION)
      return {
        ok: false,
        collection: [],
        warnings: [],
        errors: [`Unsupported collection version ${version}`]
      };
  } else {
    const rows = parseCsv(input);
    if (rows.length < 2)
      return {
        ok: false,
        collection: [],
        warnings: [],
        errors: ['CSV needs a header and at least one row']
      };
    const header = rows[0].map(h => cleanCsvValue(h).trim().toLowerCase());
    const index = new Map(header.map((h, i) => [h, i]));
    const get = (row, name) => {
      const i = index.get(name);
      return i == null ? '' : cleanCsvValue(row[i] ?? '');
    };
    if (!index.has('id') && !index.has('name'))
      return {
        ok: false,
        collection: [],
        warnings: [],
        errors: ['CSV header must include id or name']
      };
    if (!index.has('count'))
      return {
        ok: false,
        collection: [],
        warnings: [],
        errors: ['CSV header must include count']
      };
    cards = rows.slice(1).map((row, i) => ({
      id: get(row, 'id'),
      name: get(row, 'name'),
      set: get(row, 'set'),
      number: get(row, 'number'),
      count: normalizeCount(get(row, 'count')),
      row: i + 2
    }));
  }

  const collection = [];
  const warnings = [];
  const errors = [];
  const seen = new Map();

  cards.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') {
      errors.push(`Entry ${i + 1}: expected an object`);
      return;
    }
    const count = normalizeCount(raw.count ?? raw.Count);
    if (count == null) {
      errors.push(`Entry ${i + 1}: count must be a positive integer`);
      return;
    }
    const card = resolveCollectionCard(raw, cardDB);
    if (!card) {
      const label = raw.id || raw.name || `${raw.set || ''} ${raw.number || ''}`.trim();
      warnings.push(`Unknown card ${label || `(row ${i + 1})`} — skipped`);
      return;
    }
    if (seen.has(card.id)) {
      errors.push(`Duplicate card ${card.id} in import`);
      return;
    }
    seen.set(card.id, card);
    collection.push({ ...card, count });
  });

  return {
    ok: errors.length === 0,
    collection,
    warnings,
    errors
  };
}
