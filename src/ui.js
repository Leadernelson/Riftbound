import { removeCardFromCollection } from './db.js';
import {
  getCardDomains,
  getDeckDomains,
  isCardLegalForDomains,
  ownershipByName,
  getOwnedCountForCard,
  normalizeCardName,
  validateDeck,
  computeDeckOwnership,
  MIN_MAIN_DECK,
  RUNE_DECK_SIZE,
  BATTLEFIELD_COUNT,
  MAX_COPIES_PER_NAME,
} from './decks.js';

let cardDB = null;
let collection = [];

export function setRefs(cdb, coll) {
  cardDB = cdb;
  collection = coll;
}

export function renderCollection(coll, cdb) {
  cardDB = cdb;
  collection = coll;
  const list = document.getElementById('collection-list');
  const countEl = document.getElementById('collection-count');
  countEl.textContent = `${coll.reduce((s, c) => s + (c.count || 1), 0)} cards`;

  if (!coll.length) {
    list.innerHTML = '<p class="empty">No cards yet. Scan your first card.</p>';
    return;
  }

  // group by card id
  const grouped = new Map();
  for (const c of coll) {
    if (!grouped.has(c.id)) grouped.set(c.id, { ...c, total: 0 });
    grouped.get(c.id).total += c.count || 1;
  }

  list.innerHTML = '';
  for (const [id, entry] of grouped) {
    const el = document.createElement('div');
    el.className = 'collection-row';
    el.innerHTML = `
      <img class="row-img" src="${escapeHtml(entry.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(entry.name)}" loading="lazy" />
      <div class="row-info">
        <div class="row-name">${escapeHtml(entry.name)}</div>
        <div class="row-meta">${escapeHtml(entry.set.toUpperCase())} · ${escapeHtml(entry.number)} · ${escapeHtml(entry.type)}</div>
      </div>
      <div class="row-count">x${entry.total}</div>
      <button class="row-remove" type="button" aria-label="Remove one ${escapeHtml(entry.name)}" data-id="${escapeHtml(id)}">−</button>
    `;
    const removeBtn = el.querySelector('.row-remove');
    removeBtn.addEventListener('click', async () => {
      removeBtn.disabled = true;
      try {
        await removeCardFromCollection(collection, id);
        renderCollection(collection, cardDB);
      } catch (e) {
        console.error('Failed to remove card:', e);
        removeBtn.disabled = false;
      }
    });
    list.appendChild(el);
  }
}

function renderDomainPills(domains) {
  if (!domains?.length) return '';
  return `<div class="domain-row">${domains.map(d => {
    const cls = `domain-${d.toLowerCase()}`;
    return `<span class="domain-pill ${cls}">${escapeHtml(d)}</span>`;
  }).join('')}</div>`;
}

// --- Saved Decks List View ---

export function renderDecksList(decks, coll, cdb, onOpenDeck) {
  const list = document.getElementById('deck-list');
  const countEl = document.getElementById('deck-count');
  countEl.textContent = `${decks.length} ${decks.length === 1 ? 'deck' : 'decks'}`;

  if (!decks.length) {
    list.innerHTML = '<p class="empty">No decks yet. Tap <strong>+ New deck</strong> to build your first one.</p>';
    return;
  }

  const byId = new Map((cdb?.cards || []).map(c => [c.id, c]));
  list.innerHTML = '';

  for (const deck of decks) {
    const legend = deck.legendId ? byId.get(deck.legendId) : null;
    const val = validateDeck(deck, cdb);
    const own = computeDeckOwnership(deck, coll, cdb);

    const el = document.createElement('div');
    el.className = `deck-row clickable ${val.legal && own.canBuild ? 'buildable' : 'partial'}`;
    el.innerHTML = `
      <div class="deck-header">
        ${legend?.image
          ? `<img class="deck-thumb" src="${escapeHtml(legend.image)}" alt="${escapeHtml(legend.name)}" loading="lazy" />`
          : `<div class="deck-thumb deck-thumb-placeholder">?</div>`}
        <div class="deck-info">
          <div class="deck-name">${escapeHtml(deck.name || 'Untitled Deck')}</div>
          <div class="deck-sub">${escapeHtml(legend ? legend.name : 'No Legend selected')}</div>
          ${renderDomainPills(val.legendDomains)}
        </div>
        <div class="deck-badge ${val.legal ? 'buildable' : 'partial'}">
          ${val.legal ? 'Legal' : `${val.errors.length} ${val.errors.length === 1 ? 'issue' : 'issues'}`}
        </div>
      </div>
      <div class="deck-progress">
        <div class="progress-track">
          <div class="progress-fill" style="width:${own.completeness}%"></div>
        </div>
        <div class="deck-stats">${own.ownedCount}/${own.totalCount} owned · M${val.mainCount} R${val.runeCount} B${val.bfCount}</div>
      </div>
      ${own.missingCount > 0 ? `<div class="deck-missing">${own.missingCount} missing</div>` : ''}
    `;
    el.addEventListener('click', () => onOpenDeck(deck.id));
    list.appendChild(el);
  }
}

// --- Deck Editor View ---

function countInDeckByName(deck, cardDB) {
  const byId = new Map((cardDB?.cards || []).map(c => [c.id, c]));
  const map = new Map();
  for (const [id, qty] of Object.entries(deck.mainDeck || {})) {
    const c = byId.get(id);
    if (!c || qty <= 0) continue;
    const key = normalizeCardName(c.name);
    map.set(key, (map.get(key) || 0) + qty);
  }
  return map;
}

export function renderDeckEditorSummary(deck, coll, cdb) {
  const summaryEl = document.getElementById('editor-summary');
  const errorsEl = document.getElementById('editor-errors');
  const val = validateDeck(deck, cdb);
  const own = computeDeckOwnership(deck, coll, cdb);

  summaryEl.innerHTML = `
    <div class="summary-counts">
      <span>Main <strong>${val.mainCount}/${MIN_MAIN_DECK}</strong></span>
      <span>Runes <strong>${val.runeCount}/${RUNE_DECK_SIZE}</strong></span>
      <span>BF <strong>${val.bfCount}/${BATTLEFIELD_COUNT}</strong></span>
      <span>Owned <strong>${own.ownedCount}/${own.totalCount}</strong></span>
    </div>
    <span class="deck-badge ${val.legal ? 'buildable' : 'partial'}">
      ${val.legal ? 'Legal' : `${val.errors.length} ${val.errors.length === 1 ? 'issue' : 'issues'}`}
    </span>
  `;

  if (val.errors.length) {
    errorsEl.classList.remove('hidden');
    errorsEl.innerHTML = val.errors.map(e => `<div>• ${escapeHtml(e)}</div>`).join('');
  } else {
    errorsEl.classList.add('hidden');
    errorsEl.innerHTML = '';
  }
}

function buildCardMetaLine(card) {
  const parts = [card.set.toUpperCase(), card.number];
  if (card.energy != null) parts.push(`E${card.energy}`);
  if (card.might != null) parts.push(`M${card.might}`);
  return parts.join(' · ');
}

function buildOwnershipBadge(owned, needed = 1) {
  if (owned >= needed) {
    return `<span class="own-tag owned">Have ${owned}</span>`;
  }
  if (owned > 0) {
    return `<span class="own-tag missing">Have ${owned}/${needed} · Missing ${needed - owned}</span>`;
  }
  return `<span class="own-tag missing">Missing</span>`;
}

export function renderEditorDecklist(deck, coll, cdb, onChangeCard) {
  const pane = document.getElementById('editor-cards-pane');
  const byId = new Map((cdb?.cards || []).map(c => [c.id, c]));
  const ownedMap = ownershipByName(coll);
  pane.innerHTML = '';

  const addSection = (title, items, slot) => {
    const h = document.createElement('div');
    h.className = 'deck-section-title';
    h.textContent = title;
    pane.appendChild(h);

    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'None added yet. Switch to "Add cards".';
      pane.appendChild(empty);
      return;
    }

    for (const { card, qty } of items) {
      const owned = getOwnedCountForCard(card, ownedMap);
      const isMissing = owned < qty;
      const row = document.createElement('div');
      row.className = `builder-row ${isMissing ? 'is-missing' : ''}`;
      row.innerHTML = `
        <img class="row-img" src="${escapeHtml(card.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(card.name)}" loading="lazy" />
        <div class="row-info">
          <div class="row-name">${escapeHtml(card.name)} ${buildOwnershipBadge(owned, qty)}</div>
          <div class="row-meta">${escapeHtml(buildCardMetaLine(card))}</div>
          ${renderDomainPills(getCardDomains(card))}
        </div>
        <div class="stepper">
          <button class="step-btn sub" type="button" aria-label="Remove ${escapeHtml(card.name)}">−</button>
          <span class="step-count">${qty}</span>
          ${slot === 'legend' || slot === 'battlefield'
            ? ''
            : `<button class="step-btn add" type="button" aria-label="Add ${escapeHtml(card.name)}">+</button>`}
        </div>
      `;
      row.querySelector('.step-btn.sub').addEventListener('click', () => onChangeCard(card, slot, -1));
      const addBtn = row.querySelector('.step-btn.add');
      if (addBtn) addBtn.addEventListener('click', () => onChangeCard(card, slot, 1));
      pane.appendChild(row);
    }
  };

  const legend = deck.legendId ? byId.get(deck.legendId) : null;
  addSection('Legend (1)', legend ? [{ card: legend, qty: 1 }] : [], 'legend');

  const mainItems = Object.entries(deck.mainDeck || {})
    .filter(([, q]) => q > 0)
    .map(([id, q]) => ({ card: byId.get(id), qty: q }))
    .filter(x => x.card)
    .sort((a, b) => (a.card.energy ?? 99) - (b.card.energy ?? 99) || a.card.name.localeCompare(b.card.name));
  const mainTotal = mainItems.reduce((s, x) => s + x.qty, 0);
  addSection(`Main Deck (${mainTotal}/${MIN_MAIN_DECK})`, mainItems, 'main');

  const runeItems = Object.entries(deck.runeDeck || {})
    .filter(([, q]) => q > 0)
    .map(([id, q]) => ({ card: byId.get(id), qty: q }))
    .filter(x => x.card)
    .sort((a, b) => a.card.name.localeCompare(b.card.name));
  const runeTotal = runeItems.reduce((s, x) => s + x.qty, 0);
  addSection(`Rune Deck (${runeTotal}/${RUNE_DECK_SIZE})`, runeItems, 'rune');

  const bfItems = (deck.battlefields || [])
    .map(id => byId.get(id))
    .filter(Boolean)
    .map(card => ({ card, qty: 1 }));
  addSection(`Battlefields (${bfItems.length}/${BATTLEFIELD_COUNT})`, bfItems, 'battlefield');
}

export function renderCardBrowser(deck, coll, cdb, state, onChangeCard, onShowMore) {
  const list = document.getElementById('browser-list');
  const ownedMap = ownershipByName(coll);
  const legendDomains = getDeckDomains(deck, cdb);
  const mainCopiesByName = countInDeckByName(deck, cdb);
  const runeTotal = Object.values(deck.runeDeck || {}).reduce((s, n) => s + (n || 0), 0);
  const bfSet = new Set(deck.battlefields || []);

  const q = (state.query || '').toLowerCase().trim();
  const type = state.type;

  const filtered = (cdb?.cards || []).filter(card => {
    if (card.type === 'Token') return false;
    if (type && card.type !== type) return false;
    if (type !== 'Legend' && type !== 'Battlefield' && legendDomains.length) {
      if (!isCardLegalForDomains(card, legendDomains)) return false;
    }
    const owned = getOwnedCountForCard(card, ownedMap);
    if (state.ownedOnly && owned === 0) return false;
    if (q) {
      const hay = `${card.name} ${card.set} ${card.number} ${(card.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Sort: owned first? No — keep normal alphabetical/energy order, clearly flagging missing vs owned
  filtered.sort((a, b) => (a.energy ?? 99) - (b.energy ?? 99) || a.name.localeCompare(b.name));

  list.innerHTML = '';
  if (!filtered.length) {
    list.innerHTML = `<p class="empty">No matching ${escapeHtml(type || '')} cards${legendDomains.length ? ` for ${escapeHtml(legendDomains.join('/'))}` : ''}.</p>`;
    return;
  }

  const slice = filtered.slice(0, state.limit);
  for (const card of slice) {
    const owned = getOwnedCountForCard(card, ownedMap);
    let slot = 'main';
    let inDeck = 0;
    let canAdd = true;

    if (card.type === 'Legend') {
      slot = 'legend';
      inDeck = deck.legendId === card.id ? 1 : 0;
      canAdd = deck.legendId !== card.id;
    } else if (card.type === 'Rune') {
      slot = 'rune';
      inDeck = deck.runeDeck?.[card.id] || 0;
      canAdd = runeTotal < RUNE_DECK_SIZE;
    } else if (card.type === 'Battlefield') {
      slot = 'battlefield';
      inDeck = bfSet.has(card.id) ? 1 : 0;
      canAdd = !bfSet.has(card.id) && bfSet.size < BATTLEFIELD_COUNT;
    } else {
      slot = 'main';
      inDeck = deck.mainDeck?.[card.id] || 0;
      const totalNameCopies = mainCopiesByName.get(normalizeCardName(card.name)) || 0;
      canAdd = totalNameCopies < MAX_COPIES_PER_NAME;
    }

    const row = document.createElement('div');
    const isMissing = owned === 0;
    row.className = `builder-row ${inDeck > 0 ? 'in-deck' : ''} ${isMissing ? 'is-missing' : ''}`;
    row.innerHTML = `
      <img class="row-img" src="${escapeHtml(card.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(card.name)}" loading="lazy" />
      <div class="row-info">
        <div class="row-name">${escapeHtml(card.name)} ${buildOwnershipBadge(owned, Math.max(1, inDeck))}</div>
        <div class="row-meta">${escapeHtml(buildCardMetaLine(card))}</div>
        ${renderDomainPills(getCardDomains(card))}
      </div>
      <div class="stepper">
        ${slot === 'legend'
          ? `<button class="btn ${inDeck ? 'outline' : 'primary'} btn-sm pick-btn" type="button">${inDeck ? 'Selected' : 'Select'}</button>`
          : `
            <button class="step-btn sub" type="button" ${inDeck <= 0 ? 'disabled' : ''} aria-label="Remove ${escapeHtml(card.name)}">−</button>
            <span class="step-count">${inDeck}</span>
            <button class="step-btn add" type="button" ${!canAdd ? 'disabled' : ''} aria-label="Add ${escapeHtml(card.name)}">+</button>
          `}
      </div>
    `;

    if (slot === 'legend') {
      row.querySelector('.pick-btn').addEventListener('click', () => onChangeCard(card, 'legend', inDeck ? -1 : 1));
    } else {
      row.querySelector('.step-btn.sub').addEventListener('click', () => onChangeCard(card, slot, -1));
      row.querySelector('.step-btn.add').addEventListener('click', () => onChangeCard(card, slot, 1));
    }
    list.appendChild(row);
  }

  if (filtered.length > state.limit) {
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'btn outline show-more-btn';
    moreBtn.textContent = `Show more (${filtered.length - state.limit} remaining)`;
    moreBtn.addEventListener('click', onShowMore);
    list.appendChild(moreBtn);
  }
}

export function showScanResult(card, message) {
  const box = document.getElementById('last-scan');
  if (!card) {
    box.innerHTML = `<div class="scan-result fail">${escapeHtml(message)}</div>`;
    return;
  }
  box.innerHTML = `
    <div class="scan-result ok">
      <img src="${escapeHtml(card.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(card.name)}" />
      <div class="scan-result-info">
        <div class="scan-name">${escapeHtml(card.name)}</div>
        <div class="scan-code">${escapeHtml(card.set.toUpperCase())} · ${escapeHtml(card.number)}</div>
      </div>
      <div class="scan-added">Added to collection</div>
    </div>
  `;
  setTimeout(() => { box.innerHTML = ''; }, 4000);
}

export function setStatus(msg, error = false) {
  const el = document.getElementById('scan-status');
  el.textContent = msg;
  el.className = 'scan-status' + (error ? ' error' : '');
}

export function escapeHtml(s) {
  if (!s) return '';
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}
