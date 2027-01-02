import {
  getCardDomains,
  ownershipByName,
  getOwnedCountForCard,
  getUniqueCardsByName,
  normalizeCardName,
  validateDeck,
  computeDeckOwnership,
  MAIN_DECK_SIZE,
  RUNE_DECK_SIZE,
  BATTLEFIELD_COUNT,
  canAddCard,
  getMainCopiesByName,
  getChampionCandidates,
  isCardLegalForDomains,
  isBannedCard,
  isSignatureCard,
  isUniqueCard,
  getChampionTag
} from './decks.js';

let cardDB = null;
let collection = [];

export function setRefs(cdb, coll) {
  cardDB = cdb;
  collection = coll;
}

let lastCollectionUndo = null;

export function undoLastCollectionChange(collection, cardDB) {
  if (!lastCollectionUndo) return false;
  const { card, previousCount } = lastCollectionUndo;
  lastCollectionUndo = null;
  const toast = document.getElementById('collection-toast');
  if (toast) toast.classList.add('hidden');
  setCollectionCardQty(collection, card, previousCount, cardDB);
  return true;
}

function setCollectionCardQty(collection, card, count, cardDB) {
  import('./db.js').then(({ setCollectionCard }) => {
    setCollectionCard(collection, card, count)
      .then(() => renderCollection(collection, cardDB))
      .catch(e => console.error('Could not update collection:', e));
  });
}

function showCollectionToast(message) {
  const toast = document.getElementById('collection-toast');
  if (!toast) return;
  toast.textContent = '';
  const text = document.createElement('span');
  text.textContent = message;
  toast.appendChild(text);
  const undo = document.createElement('button');
  undo.type = 'button';
  undo.className = 'btn outline btn-sm';
  undo.textContent = 'Undo';
  undo.addEventListener('click', () => undoLastCollectionChange(collection, cardDB));
  toast.appendChild(undo);
  toast.classList.remove('hidden');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.add('hidden'), 6000);
}

export function renderCollection(coll, cdb) {
  cardDB = cdb;
  collection = coll;
  const list = document.getElementById('collection-list');
  const countEl = document.getElementById('collection-count');
  const searchEl = document.getElementById('collection-search');
  const domainEl = document.getElementById('collection-domain');
  const typeEl = document.getElementById('collection-type');
  const sortEl = document.getElementById('collection-sort');

  const query = (searchEl?.value || '').toLowerCase().trim();
  const domainFilter = domainEl?.value || 'all';
  const typeFilter = typeEl?.value || 'all';
  const sort = sortEl?.value || 'name';

  const filtered = (coll || []).filter(entry => {
    const card = entry;
    if (query) {
      const hay =
        `${card.name || ''} ${card.set || ''} ${card.number || ''} ${card.type || ''} ${(card.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    if (domainFilter !== 'all') {
      const domains = Array.isArray(card.domains) ? card.domains : card.domain ? [card.domain] : [];
      if (!domains.includes(domainFilter)) return false;
    }
    if (typeFilter !== 'all' && card.type !== typeFilter) return false;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (sort === 'count') return (b.count || 1) - (a.count || 1);
    if (sort === 'set')
      return (
        String(a.set || '').localeCompare(String(b.set || '')) ||
        String(a.number || '').localeCompare(String(b.number || ''))
      );
    return String(a.name || '').localeCompare(String(b.name || ''));
  });

  // Group by id but keep filtered/sorted rows.
  const grouped = new Map();
  for (const c of sorted) {
    if (!grouped.has(c.id)) grouped.set(c.id, { ...c, total: 0 });
    grouped.get(c.id).total += c.count || 1;
  }

  const totalCards = coll.reduce((s, c) => s + (c.count || 1), 0);
  if (countEl) countEl.textContent = `${totalCards} cards`;

  if (!grouped.size) {
    list.innerHTML = '<p class="empty">No cards match these filters.</p>';
    return;
  }

  list.innerHTML = '';
  for (const [id, entry] of grouped) {
    const el = document.createElement('div');
    el.className = 'collection-row';
    el.dataset.id = id;
    el.innerHTML = `
      <img class="row-img" src="${escapeHtml(entry.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(entry.name)}" loading="lazy" />
      <div class="row-info">
        <div class="row-name">${escapeHtml(entry.name)}</div>
        <div class="row-meta">${escapeHtml(String(entry.set || '').toUpperCase())} · ${escapeHtml(entry.number || '')} · ${escapeHtml(entry.type || '')}</div>
      </div>
      <div class="row-count">x${entry.total}</div>
      <button class="row-add" type="button" aria-label="Add one ${escapeHtml(entry.name)}" data-id="${escapeHtml(id)}">+</button>
      <button class="row-remove" type="button" aria-label="Remove one ${escapeHtml(entry.name)}" data-id="${escapeHtml(id)}">−</button>
    `;
    list.appendChild(el);
  }

  if (!list._bound) {
    list._bound = true;
    list.addEventListener('click', async e => {
      const addBtn = e.target.closest('.row-add');
      const removeBtn = e.target.closest('.row-remove');
      const btn = addBtn || removeBtn;
      if (!btn) return;
      const cardId = btn.dataset.id;
      const card = (collection || []).find(c => c.id === cardId);
      if (!card) return;
      btn.disabled = true;
      try {
        if (addBtn) {
          const previous = card.count || 1;
          await (await import('./db.js')).addCardToCollection(collection, card);
          lastCollectionUndo = { card: { ...card }, previousCount: previous };
          showCollectionToast(`Added 1 ${card.name}`);
        } else {
          const previous = card.count || 1;
          await (await import('./db.js')).removeCardFromCollection(collection, cardId);
          lastCollectionUndo = { card: { ...card }, previousCount: previous };
          showCollectionToast(`Removed 1 ${card.name}`);
        }
        renderCollection(collection, cardDB);
      } catch (err) {
        console.error('Could not update collection:', err);
        btn.disabled = false;
      }
    });
  }
}

function renderDomainPills(domains) {
  if (!domains?.length) return '';
  return `<div class="domain-row">${domains
    .map(d => {
      const cls = `domain-${d.toLowerCase()}`;
      return `<span class="domain-pill ${cls}" role="img" aria-label="${escapeHtml(d)}" title="${escapeHtml(d)}"><span class="domain-dot ${d.toLowerCase()}" aria-hidden="true"></span></span>`;
    })
    .join('')}</div>`;
}

function buildOwnershipBadge(owned, needed = 1) {
  const missing = Math.max(0, needed - owned);
  return `<span class="own-tag ${missing > 0 ? 'missing' : 'owned'}">Owned ${owned}/${needed} · Missing ${missing}</span>`;
}

function buildBrowseOwnershipBadge(owned) {
  return owned > 0
    ? `<span class="own-tag owned">Owned ${owned}</span>`
    : `<span class="own-tag missing">Not owned</span>`;
}

function buildCardMetaLine(card) {
  const parts = [card.type];
  parts.push(`${card.set.toUpperCase()} ${card.number}`);
  if (card.energy != null) parts.push(`E${card.energy}`);
  if (card.might != null) parts.push(`M${card.might}`);
  return parts.join(' · ');
}

function progressBar(percent, cls = '') {
  return `<div class="deck-progress">
    <div class="progress-track"><div class="progress-fill ${cls}" style="width:${Math.max(0, Math.min(100, percent))}%"></div></div>
  </div>`;
}

// --- Saved Decks List View ---

export function renderDecksList(decks, coll, cdb, onOpenDeck, handlers = {}) {
  const list = document.getElementById('deck-list');
  const countEl = document.getElementById('deck-count');
  const searchEl = document.getElementById('deck-search');
  const sortEl = document.getElementById('deck-sort');

  const q = (searchEl?.value || '').toLowerCase().trim();
  const sort = sortEl?.value || 'updated';

  let filtered = (decks || []).filter(deck => {
    if (!q) return true;
    const legend = cdb?.byId?.get(deck.legendId);
    const champion = cdb?.byId?.get(deck.chosenChampionId);
    const hay = `${deck.name || ''} ${legend?.name || ''} ${champion?.name || ''}`.toLowerCase();
    return hay.includes(q);
  });

  filtered = [...filtered].sort((a, b) => {
    if (sort === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
    if (sort === 'missing') {
      const oa = computeDeckOwnership(a, coll, cdb);
      const ob = computeDeckOwnership(b, coll, cdb);
      return ob.missingCount - oa.missingCount;
    }
    if (sort === 'updated') return 0;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });

  if (countEl)
    countEl.textContent = `${filtered.length} ${filtered.length === 1 ? 'deck' : 'decks'}`;

  if (!filtered.length) {
    list.innerHTML = decks?.length
      ? '<p class="empty">No decks match these filters.</p>'
      : '<p class="empty">No decks yet. Tap <strong>+ New deck</strong> to build one from your collection.</p>';
    return;
  }

  const byId = cdb?.byId || new Map((cdb?.cards || []).map(c => [c.id, c]));
  list.innerHTML = '';

  for (const deck of filtered) {
    const legend = deck.legendId ? byId.get(deck.legendId) : null;
    const champion = deck.chosenChampionId ? byId.get(deck.chosenChampionId) : null;
    const val = validateDeck(deck, cdb);
    const own = computeDeckOwnership(deck, coll, cdb);

    const badgeText = val.legal ? 'Legal ✓' : val.errors.length ? 'Illegal' : 'Incomplete';
    const badgeClass = val.legal ? 'buildable' : val.errors.length ? 'illegal' : 'partial';
    const rowClass =
      val.legal && own.canBuild ? 'buildable' : val.errors.length ? 'illegal' : 'partial';

    const el = document.createElement('div');
    el.className = `deck-row clickable ${rowClass}`;
    el.setAttribute('tabindex', '0');
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `Open deck ${deck.name || 'Untitled Deck'}`);
    const ownershipLine =
      own.totalCount === 0
        ? ''
        : own.missingCount > 0
          ? `<div class="deck-missing">${own.missingCount} missing (${own.missingList.length} unique) · ${own.ownedCount}/${own.totalCount} owned</div>`
          : `<div class="deck-owned">All ${own.totalCount} cards owned</div>`;

    el.innerHTML = `
      <div class="deck-header">
        ${
          legend?.image
            ? `<img class="deck-thumb" src="${escapeHtml(legend.image)}" alt="${escapeHtml(legend.name)}" loading="lazy" />`
            : `<div class="deck-thumb deck-thumb-placeholder">?</div>`
        }
        <div class="deck-info">
          <div class="deck-name">${escapeHtml(deck.name || 'Untitled Deck')}</div>
          <div class="deck-sub">${escapeHtml(legend ? legend.name : 'No Legend selected')}${champion ? ` · ${escapeHtml(champion.name)}` : ''}</div>
          ${renderDomainPills(val.legendDomains)}
        </div>
        <div class="deck-badge ${badgeClass}">${badgeText}</div>
      </div>
      ${progressBar(own.completeness)}
      <div class="deck-stats">${own.ownedCount}/${own.totalCount} owned · M${val.mainCount}/${MAIN_DECK_SIZE} R${val.runeCount}/${RUNE_DECK_SIZE} B${val.bfCount}/${BATTLEFIELD_COUNT}</div>
      ${ownershipLine}
      <div class="deck-row-actions">
        <button class="btn outline btn-sm" type="button" data-action="duplicate" data-id="${escapeHtml(deck.id)}">Duplicate</button>
        <button class="btn outline btn-sm" type="button" data-action="export" data-id="${escapeHtml(deck.id)}">Export</button>
      </div>
    `;
    el.addEventListener('click', e => {
      if (e.target.closest('.deck-row-actions')) return;
      onOpenDeck(deck.id);
    });
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onOpenDeck(deck.id);
      }
    });
    list.appendChild(el);
  }

  if (!list._bound) {
    list._bound = true;
    list.addEventListener('click', e => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      e.stopPropagation();
      const id = btn.dataset.id;
      if (btn.dataset.action === 'duplicate') handlers.onDuplicate?.(id);
      if (btn.dataset.action === 'export') handlers.onExport?.(id);
    });
  }
}

// --- Build from Collection: Legend options ranked by missing cards ---

export function renderBuildOptions(options, state, onPickOption) {
  const list = document.getElementById('build-list');
  const subEl = document.getElementById('build-sub');
  const byId = cardDB?.byId || new Map((cardDB?.cards || []).map(c => [c.id, c]));
  const q = (state.query || '').toLowerCase().trim();
  const filter = state.filter || 'all';

  const filtered = (options || []).filter(opt => {
    if (filter === 'owned' && !opt.ownedLegend) return false;
    if (filter === 'legal' && !(opt.validation.legal && opt.ownership.missingCount === 0))
      return false;
    if (q) {
      const hay =
        `${opt.legend.name} ${(opt.legend.tags || []).join(' ')} ${getCardDomains(opt.legend).join(' ')} ${opt.legend.type}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (subEl) {
    subEl.textContent = `${filtered.length} of ${(options || []).length} Legends · sorted by fewest missing cards from your collection`;
  }

  if (!filtered.length) {
    list.innerHTML = `<p class="empty">No Legends match these filters.${filter === 'owned' || filter === 'legal' ? ' Try <strong>All</strong> or scan more cards.' : ''}</p>`;
    return;
  }

  list.innerHTML = '';
  for (const opt of filtered) {
    const { legend, deck, validation, ownership, ownedLegend } = opt;
    const champion = deck.chosenChampionId ? byId.get(deck.chosenChampionId) : null;
    const canBuildNow = validation.legal && ownership.missingCount === 0;
    const badgeText = canBuildNow
      ? 'Can build now'
      : validation.legal
        ? `Missing ${ownership.missingCount}`
        : 'Illegal';
    const badgeClass = canBuildNow ? 'buildable' : validation.legal ? 'partial' : 'illegal';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `deck-row clickable build-option ${canBuildNow ? 'buildable' : validation.legal ? 'partial' : 'illegal'}`;
    btn.setAttribute('aria-label', `Build ${legend.name} from collection`);
    btn.innerHTML = `
      <div class="deck-header">
        <img class="deck-thumb" src="${escapeHtml(legend.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(legend.name)}" loading="lazy" />
        <div class="deck-info">
          <div class="deck-name">${escapeHtml(legend.name)}</div>
          <div class="deck-sub">Champion: ${escapeHtml(champion ? champion.name : '—')}
            <span class="own-tag ${ownedLegend ? 'owned' : 'missing'}">${ownedLegend ? 'Legend owned' : 'Legend missing'}</span>
          </div>
          ${renderDomainPills(getCardDomains(legend))}
        </div>
        <div class="deck-badge ${badgeClass}">${badgeText}</div>
      </div>
      ${progressBar(ownership.completeness, canBuildNow ? '' : 'partial')}
      <div class="deck-stats">You own ${ownership.ownedCount}/${ownership.totalCount} · ${ownership.missingCount} missing (${ownership.missingList.length} unique)</div>
    `;
    btn.addEventListener('click', () => onPickOption(opt));
    list.appendChild(btn);
  }
}

// --- Recommended builds: collection-first deck suggestions ---

export function renderAutoBuildOptions(options, state, onPickOption, onScan, onBack) {
  const listEl = document.getElementById('auto-build-list');
  const subEl = document.getElementById('auto-build-sub');
  const summary = state?.summary || null;
  const noOwnedLegends = state?.noOwnedLegends ?? false;

  if (subEl) {
    subEl.textContent = options?.length
      ? 'Suggested decks built around the cards you own, ranked by how much of each deck you already own.'
      : summary?.totalCards
        ? 'Add some Units, Spells, or Gear to your collection to get recommended builds.'
        : 'Scan some cards to get recommended builds.';
  }

  if (!listEl) return;
  listEl.innerHTML = '';

  if (!options?.length) {
    const empty =
      summary?.totalCards === 0
        ? 'Your collection is empty. Scan some cards to get recommended builds.'
        : "Your collection doesn't have any Units, Spells, or Gear yet. Add a few main-deck cards and we'll suggest builds.";
    const emptyRow = document.createElement('div');
    emptyRow.className = 'deck-row partial';
    emptyRow.innerHTML = `
      <div class="deck-info">
        <div class="deck-name">No recommended builds yet</div>
        <div class="deck-sub">${escapeHtml(empty)}</div>
      </div>
      <button type="button" class="btn primary btn-sm" data-auto-scan>Scan cards</button>
    `;
    emptyRow.querySelector('[data-auto-scan]').addEventListener('click', onScan);
    listEl.appendChild(emptyRow);
    return;
  }

  if (noOwnedLegends) {
    const note = document.createElement('div');
    note.className = 'build-note';
    note.innerHTML = `
      <span>No Legends owned yet. These picks choose the Legend that best fits your collection and mark it as not owned — you'll need that Legend (and a matching Chosen Champion) to play. Everything else is built from your cards.</span>
      <span class="build-note-actions">
        <button type="button" class="btn outline btn-sm" data-auto-scan>Scan cards</button>
        <button type="button" class="btn outline btn-sm" data-auto-back>All Legends</button>
      </span>
    `;
    note.querySelector('[data-auto-scan]').addEventListener('click', onScan);
    note.querySelector('[data-auto-back]')?.addEventListener('click', onBack);
    listEl.appendChild(note);
  }

  const byId = cardDB?.byId || new Map((cardDB?.cards || []).map(c => [c.id, c]));

  for (const opt of options) {
    const { legend, deck, validation, ownership, ownedLegend, reason } = opt;
    const champion = deck.chosenChampionId ? byId.get(deck.chosenChampionId) : null;
    const canBuildNow = validation.legal && ownership.missingCount === 0;
    const badgeText = canBuildNow
      ? 'Can build now'
      : validation.legal
        ? `Missing ${ownership.missingCount}`
        : 'Illegal';
    const badgeClass = canBuildNow ? 'buildable' : validation.legal ? 'partial' : 'illegal';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `deck-row clickable build-option ${canBuildNow ? 'buildable' : validation.legal ? 'partial' : 'illegal'}`;
    btn.setAttribute('aria-label', `Build recommended deck for ${legend.name}`);
    btn.innerHTML = `
      <div class="deck-header">
        <img class="deck-thumb" src="${escapeHtml(legend.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(legend.name)}" loading="lazy" />
        <div class="deck-info">
          <div class="deck-name">${escapeHtml(legend.name)}</div>
          <div class="deck-sub">Champion: ${escapeHtml(champion ? champion.name : '—')}
            <span class="own-tag ${ownedLegend ? 'owned' : 'missing'}">${ownedLegend ? 'Legend owned' : 'Legend not owned'}</span>
          </div>
          ${renderDomainPills(getCardDomains(legend))}
        </div>
        <div class="deck-badge ${badgeClass}">${badgeText}</div>
      </div>
      ${progressBar(ownership.completeness, canBuildNow ? '' : 'partial')}
      <div class="deck-stats">You own ${ownership.ownedCount}/${ownership.totalCount} · ${ownership.missingCount} missing (${ownership.missingList.length} unique)</div>
      <div class="deck-meta">${escapeHtml(reason || '')}</div>
    `;
    btn.addEventListener('click', () => onPickOption(opt));
    listEl.appendChild(btn);
  }
}

// --- Deck Editor: status summary, slot chips, banner & rule errors ---

export function renderDeckEditorSummary(deck, coll, cdb, opts = {}) {
  const summaryEl = document.getElementById('editor-summary');
  const errorsEl = document.getElementById('editor-errors');
  const bannerEl = document.getElementById('editor-banner');
  const badgeEl = document.getElementById('editor-status-badge');
  const missingSummaryEl = document.getElementById('editor-missing-summary');
  const unsavedEl = document.getElementById('editor-unsaved');
  const missingTabCount = document.getElementById('missing-tab-count');
  const val = validateDeck(deck, cdb);
  const own = computeDeckOwnership(deck, coll, cdb);
  const byId = cdb?.byId || new Map((cdb?.cards || []).map(c => [c.id, c]));
  const legend = deck.legendId ? byId.get(deck.legendId) : null;

  // Legality badge
  const badgeText = val.legal ? 'Legal ✓' : val.errors.length ? 'Illegal' : 'Incomplete';
  const badgeClass = val.legal ? 'buildable' : val.errors.length ? 'illegal' : 'partial';
  if (badgeEl) {
    badgeEl.textContent = badgeText;
    badgeEl.className = `deck-badge ${badgeClass}`;
  }

  // Missing summary
  if (missingSummaryEl) {
    if (!own.totalCount) {
      missingSummaryEl.textContent = 'Empty deck';
      missingSummaryEl.classList.remove('all-owned');
    } else if (own.missingCount > 0) {
      missingSummaryEl.textContent = `Missing ${own.missingCount} ${own.missingCount === 1 ? 'copy' : 'copies'} (${own.missingList.length} unique) · ${own.ownedCount}/${own.totalCount} owned`;
      missingSummaryEl.classList.remove('all-owned');
    } else {
      missingSummaryEl.textContent = `All ${own.totalCount} cards owned`;
      missingSummaryEl.classList.add('all-owned');
    }
  }
  if (unsavedEl) unsavedEl.classList.toggle('hidden', !opts.dirty);
  if (missingTabCount)
    missingTabCount.textContent = own.missingCount > 0 ? `(${own.missingCount})` : '';

  // Chosen Champion banner
  if (bannerEl) {
    if (!deck.chosenChampionId) {
      bannerEl.classList.remove('hidden');
      bannerEl.innerHTML = `<span>No Chosen Champion yet — a legal deck needs a Champion unit matching this Legend's champion.</span>
        <button type="button" class="section-add-btn" id="btn-banner-champion">Choose Champion</button>`;
      bannerEl
        .querySelector('#btn-banner-champion')
        ?.addEventListener('click', () => opts.onChooseChampion?.());
    } else {
      bannerEl.classList.add('hidden');
      bannerEl.innerHTML = '';
    }
  }

  // Rule violations
  if (val.errors.length) {
    errorsEl.classList.remove('hidden');
    errorsEl.innerHTML = val.errors.map(e => `<div>• ${escapeHtml(e)}</div>`).join('');
  } else {
    errorsEl.classList.add('hidden');
    errorsEl.innerHTML = '';
  }

  const hasMainError = val.errors.some(e =>
    /Main|Off-domain cards|copies|Unique|Signature|Banned in Constructed|Champion|Cannot be in/i.test(
      e
    )
  );
  const hasRuneError = val.errors.some(e => /rune/i.test(e));
  const hasBfError = val.errors.some(e => /Battlefield/i.test(e));

  summaryEl.innerHTML = `
    <button type="button" class="slot-chip ${legend ? 'done' : ''}" data-slot="legend">
      <span>Legend</span>
      <strong>${legend ? '✓ Set' : 'Pick'}</strong>
    </button>
    <button type="button" class="slot-chip ${hasMainError ? 'invalid' : val.mainCount === MAIN_DECK_SIZE && deck.chosenChampionId && !val.incomplete.includes('main') ? 'done' : ''}" data-slot="main">
      <span>Main</span>
      <strong>${val.mainCount}/${MAIN_DECK_SIZE}</strong>
    </button>
    <button type="button" class="slot-chip ${hasRuneError ? 'invalid' : val.runeCount === RUNE_DECK_SIZE ? 'done' : ''}" data-slot="rune">
      <span>Runes</span>
      <strong>${val.runeCount}/${RUNE_DECK_SIZE}</strong>
    </button>
    <button type="button" class="slot-chip ${hasBfError ? 'invalid' : val.bfCount === BATTLEFIELD_COUNT ? 'done' : ''}" data-slot="battlefield">
      <span>BF</span>
      <strong>${val.bfCount}/${BATTLEFIELD_COUNT}</strong>
    </button>
  `;
  summaryEl.querySelectorAll('.slot-chip').forEach(btn => {
    btn.addEventListener('click', () => opts.onChipClick?.(btn.dataset.slot));
  });
}

// --- Deck Editor: Decklist ---

export function renderEditorDecklist(deck, coll, cdb, handlers) {
  const pane = document.getElementById('editor-cards-pane');
  const byId = cdb?.byId || new Map((cdb?.cards || []).map(c => [c.id, c]));
  const ownedMap = ownershipByName(coll);
  const chosen = deck.chosenChampionId ? byId.get(deck.chosenChampionId) : null;
  const chosenKey = chosen ? normalizeCardName(chosen.name) : null;
  pane.innerHTML = '';

  const makeHeader = (title, actionLabel, onAction) => {
    const header = document.createElement('div');
    header.className = 'deck-section-header';
    const h = document.createElement('div');
    h.className = 'deck-section-title';
    h.textContent = title;
    header.appendChild(h);
    if (actionLabel) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'section-add-btn';
      btn.textContent = actionLabel;
      btn.addEventListener('click', onAction);
      header.appendChild(btn);
    }
    pane.appendChild(header);
  };

  const makeEmpty = text => {
    const p = document.createElement('p');
    p.className = 'empty small';
    p.textContent = text;
    pane.appendChild(p);
  };

  const makeRow = ({ card, qty, slot, tag = '' }) => {
    const owned = getOwnedCountForCard(card, ownedMap);
    const canAdd =
      slot === 'main' || slot === 'rune' ? canAddCard(deck, card, cdb) : { ok: false, reason: '' };
    const row = document.createElement('div');
    row.className = `builder-row ${tag ? 'champion-row' : ''}`;
    const extraTags = [
      tag ? `<span class="tag-champion">${escapeHtml(tag)}</span>` : '',
      isSignatureCard(card) ? '<span class="tag-card">Signature</span>' : '',
      isUniqueCard(card, cdb) ? '<span class="tag-card">Unique</span>' : ''
    ]
      .filter(Boolean)
      .join(' ');
    const stepperHtml =
      slot === 'legend'
        ? ''
        : `
      <div class="stepper">
        <button class="step-btn sub" type="button" aria-label="Remove ${escapeHtml(card.name)}">−</button>
        <span class="step-count">${qty}</span>
        ${
          slot === 'battlefield'
            ? ''
            : `<button class="step-btn add" type="button"
          aria-disabled="${canAdd.ok ? 'false' : 'true'}"
          title="${escapeHtml(canAdd.ok ? `Add ${card.name}` : canAdd.reason)}"
          aria-label="Add ${escapeHtml(card.name)}">+</button>`
        }
      </div>
    `;
    row.innerHTML = `
      <img class="row-img" src="${escapeHtml(card.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(card.name)}" loading="lazy" />
      <div class="row-info">
        <div class="row-name">${escapeHtml(card.name)} ${buildOwnershipBadge(owned, qty)} ${extraTags}</div>
        <div class="row-meta">${escapeHtml(buildCardMetaLine(card))}</div>
        ${renderDomainPills(getCardDomains(card))}
      </div>
      ${stepperHtml}
    `;
    row
      .querySelector('.step-btn.sub')
      ?.addEventListener('click', () => handlers.onChangeCard(card, slot, -1));
    const addBtn = row.querySelector('.step-btn.add');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        if (canAdd.ok) handlers.onChangeCard(card, slot, 1);
        else handlers.onBlockedAdd?.(card, canAdd.reason);
      });
    }
    pane.appendChild(row);
  };

  // Legend
  const legend = deck.legendId ? byId.get(deck.legendId) : null;
  makeHeader('Legend (1)', legend ? 'Change' : 'Pick', () => handlers.onJumpToSlot('legend'));
  if (legend) makeRow({ card: legend, qty: 1, slot: 'legend' });
  else makeEmpty('No Legend selected.');

  // Main Deck + Chosen Champion bar
  const mainItems = Object.entries(deck.mainDeck || {})
    .filter(([, q]) => q > 0)
    .map(([id, qty]) => ({ card: byId.get(id), qty }))
    .filter(x => x.card)
    .sort(
      (a, b) =>
        (a.card.energy ?? 99) - (b.card.energy ?? 99) || a.card.name.localeCompare(b.card.name)
    );
  const mainTotal = mainItems.reduce((s, x) => s + x.qty, 0);
  makeHeader(`Main Deck (${mainTotal}/${MAIN_DECK_SIZE})`, '+ Add', () =>
    handlers.onJumpToSlot('main')
  );

  const champBar = document.createElement('button');
  champBar.type = 'button';
  champBar.className = `champion-bar ${chosen ? '' : 'missing'}`;
  champBar.innerHTML = chosen
    ? `<span class="champion-star">★</span><span class="champion-text">Chosen Champion: <strong>${escapeHtml(chosen.name)}</strong></span><span class="champion-change">Change</span>`
    : `<span class="champion-star">★</span><span class="champion-text">Choose your Chosen Champion (required)</span><span class="champion-change">Choose</span>`;
  champBar.addEventListener('click', () => handlers.onChooseChampion?.());
  pane.appendChild(champBar);

  if (!mainItems.length)
    makeEmpty('No main deck cards yet — tap + Add or choose a Legend to auto-build.');
  for (const { card, qty } of mainItems) {
    const tag = chosenKey === normalizeCardName(card.name) ? 'Chosen Champion' : '';
    makeRow({ card, qty, slot: 'main', tag });
  }

  // Rune Deck
  const runeItems = Object.entries(deck.runeDeck || {})
    .filter(([, q]) => q > 0)
    .map(([id, qty]) => ({ card: byId.get(id), qty }))
    .filter(x => x.card)
    .sort((a, b) => a.card.name.localeCompare(b.card.name));
  const runeTotal = runeItems.reduce((s, x) => s + x.qty, 0);
  makeHeader(`Rune Deck (${runeTotal}/${RUNE_DECK_SIZE})`, '+ Add', () =>
    handlers.onJumpToSlot('rune')
  );
  if (!runeItems.length) makeEmpty('No runes yet — tap + Add or use a quick split.');
  for (const { card, qty } of runeItems) makeRow({ card, qty, slot: 'rune' });

  // Battlefields
  const bfItems = (deck.battlefields || [])
    .map(id => byId.get(id))
    .filter(Boolean)
    .map(card => ({ card, qty: 1 }));
  makeHeader(`Battlefields (${bfItems.length}/${BATTLEFIELD_COUNT})`, '+ Add', () =>
    handlers.onJumpToSlot('battlefield')
  );
  if (!bfItems.length) makeEmpty('No battlefields yet — pick 3 with different names.');
  for (const { card } of bfItems) makeRow({ card, qty: 1, slot: 'battlefield' });
}

// --- Deck Editor: Card Browser (Add cards) ---

export function renderCardBrowser(deck, coll, cdb, state, handlers) {
  const list = document.getElementById('browser-list');
  const splitsEl = document.getElementById('rune-splits');
  const byId = cdb?.byId || new Map((cdb?.cards || []).map(c => [c.id, c]));
  const ownedMap = ownershipByName(coll);
  const legend = deck.legendId ? byId.get(deck.legendId) : null;
  const legendDomains = getCardDomains(legend).filter(d => d && d !== 'Colorless');
  const championTag = getChampionTag(legend, cdb);
  const mainNameCounts = getMainCopiesByName(deck, cdb);
  const runeNameCounts = new Map();
  for (const [id, qty] of Object.entries(deck.runeDeck || {})) {
    if (!(qty > 0)) continue;
    const card = byId.get(id);
    if (!card) continue;
    const key = normalizeCardName(card.name);
    runeNameCounts.set(key, (runeNameCounts.get(key) || 0) + qty);
  }
  const bfNames = new Set(
    (deck.battlefields || []).map(id => normalizeCardName(byId.get(id)?.name)).filter(Boolean)
  );

  // Quick rune split presets for two-domain Legends
  if (splitsEl) {
    if (state.type === 'Rune' && legendDomains.length === 2) {
      const [dA, dB] = legendDomains;
      const presets = [
        [6, 6],
        [8, 4],
        [4, 8],
        [12, 0],
        [0, 12]
      ];
      splitsEl.classList.remove('hidden');
      splitsEl.innerHTML = `<span>Quick split (${escapeHtml(dA)}/${escapeHtml(dB)}):</span>`;
      for (const [a, b] of presets) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'rune-split-btn';
        btn.textContent = `${a} / ${b}`;
        btn.addEventListener('click', () => handlers.onRuneSplit(dA, a, dB, b));
        splitsEl.appendChild(btn);
      }
    } else {
      splitsEl.classList.add('hidden');
      splitsEl.innerHTML = '';
    }
  }

  if (!legend) {
    list.innerHTML = '<p class="empty">Pick a Legend first to see cards that fit.</p>';
    return;
  }

  const q = (state.query || '').toLowerCase().trim();
  const type = state.type;
  const MAIN_TYPES = new Set(['Unit', 'Spell', 'Gear']);

  const rawFiltered = (cdb?.cards || []).filter(card => {
    if (card.type === 'Token' || card.type === 'Legend') return false;
    if (Array.isArray(card.types) && card.types.includes('Token')) return false;
    if (type === 'All') {
      if (!MAIN_TYPES.has(card.type)) return false;
    } else if (card.type !== type) {
      return false;
    }
    if (isBannedCard(card, cdb)) return false;
    if (type !== 'Battlefield') {
      if (!isCardLegalForDomains(card, legendDomains)) return false;
      if (isSignatureCard(card) && !(championTag && (card.tags || []).includes(championTag)))
        return false;
    }
    const owned = getOwnedCountForCard(card, ownedMap);
    if (state.ownedOnly && owned === 0) return false;
    if (q) {
      const hay =
        `${card.name} ${card.type} ${card.set} ${card.number} ${(card.tags || []).join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Deduplicate alt-art printings (preferring owned printings, then standard)
  const filtered = getUniqueCardsByName(rawFiltered, coll);
  filtered.sort((a, b) => {
    const ao = getOwnedCountForCard(a, ownedMap) > 0 ? 1 : 0;
    const bo = getOwnedCountForCard(b, ownedMap) > 0 ? 1 : 0;
    return bo - ao || (a.energy ?? 99) - (b.energy ?? 99) || a.name.localeCompare(b.name);
  });

  list.innerHTML = '';
  if (!filtered.length) {
    list.innerHTML = `<p class="empty">No matching cards${legend ? ` for ${escapeHtml(legend.name)}` : ''}.</p>`;
    return;
  }

  const slice = filtered.slice(0, state.limit);
  for (const card of slice) {
    const owned = getOwnedCountForCard(card, ownedMap);
    const nameKey = normalizeCardName(card.name);
    let slot = 'main';
    let inDeck;
    if (card.type === 'Rune') {
      slot = 'rune';
      inDeck = runeNameCounts.get(nameKey) || 0;
    } else if (card.type === 'Battlefield') {
      slot = 'battlefield';
      inDeck = bfNames.has(nameKey) ? 1 : 0;
    } else {
      inDeck = mainNameCounts.get(nameKey) || 0;
    }
    const canAdd = canAddCard(deck, card, cdb);
    const addTitle = canAdd.ok ? `Add ${card.name}` : canAdd.reason;

    const row = document.createElement('div');
    row.className = `builder-row ${inDeck > 0 ? 'in-deck' : ''}`;
    row.innerHTML = `
      <img class="row-img" src="${escapeHtml(card.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(card.name)}" loading="lazy" />
      <div class="row-info">
        <div class="row-name">${escapeHtml(card.name)} ${buildBrowseOwnershipBadge(owned)}
          ${isSignatureCard(card) ? '<span class="tag-card">Signature</span>' : ''}
          ${isUniqueCard(card, cdb) ? '<span class="tag-card">Unique</span>' : ''}
        </div>
        <div class="row-meta">${escapeHtml(buildCardMetaLine(card))}</div>
        ${renderDomainPills(getCardDomains(card))}
      </div>
      <div class="stepper">
        <button class="step-btn sub" type="button" ${inDeck <= 0 ? 'disabled' : ''} aria-label="Remove ${escapeHtml(card.name)}">−</button>
        <span class="step-count">${inDeck}</span>
        <button class="step-btn add" type="button" aria-disabled="${canAdd.ok ? 'false' : 'true'}" title="${escapeHtml(addTitle)}" aria-label="Add ${escapeHtml(card.name)}">+</button>
      </div>
    `;
    row
      .querySelector('.step-btn.sub')
      .addEventListener('click', () => handlers.onChangeCard(card, slot, -1));
    row.querySelector('.step-btn.add').addEventListener('click', () => {
      if (canAdd.ok) handlers.onChangeCard(card, slot, 1);
      else handlers.onBlockedAdd?.(card, canAdd.reason);
    });
    list.appendChild(row);
  }

  if (filtered.length > state.limit) {
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'btn outline show-more-btn';
    moreBtn.textContent = `Show more (${filtered.length - state.limit} remaining)`;
    moreBtn.addEventListener('click', handlers.onShowMore);
    list.appendChild(moreBtn);
  }
}

// --- Deck Editor: Missing Cards ---

export function renderEditorMissing(deck, coll, cdb, onCopyMissing) {
  const pane = document.getElementById('editor-missing-pane');
  const own = computeDeckOwnership(deck, coll, cdb);
  pane.innerHTML = '';

  const summary = document.createElement('div');
  summary.className = `missing-summary ${own.missingCount === 0 ? 'complete' : ''}`;
  if (own.missingCount === 0) {
    summary.innerHTML = `
      <div class="missing-headline">${own.totalCount ? 'You own every card for this deck' : 'This deck is empty'}</div>
      <div class="missing-sub">${own.totalCount ? `${own.totalCount} cards needed · nothing missing` : 'Add cards to see what is missing.'}</div>
    `;
  } else {
    summary.innerHTML = `
      <div class="missing-headline">Missing ${own.missingCount} ${own.missingCount === 1 ? 'copy' : 'copies'}</div>
      <div class="missing-sub">${own.missingList.length} unique ${own.missingList.length === 1 ? 'card' : 'cards'} · you own ${own.ownedCount}/${own.totalCount}</div>
      <button type="button" class="btn outline btn-sm" id="btn-copy-missing">Copy missing list</button>
    `;
    summary.querySelector('#btn-copy-missing')?.addEventListener('click', () => onCopyMissing?.());
  }
  pane.appendChild(summary);

  if (own.missingList.length) {
    const list = document.createElement('div');
    list.className = 'card-list';
    for (const m of own.missingList) {
      const row = document.createElement('div');
      row.className = 'builder-row missing-row';
      row.innerHTML = `
        <img class="row-img" src="${escapeHtml(m.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(m.name)}" loading="lazy" />
        <div class="row-info">
          <div class="row-name">${escapeHtml(m.name)}</div>
          <div class="row-meta">Need ${m.needed} · Have ${m.have}</div>
        </div>
        <span class="own-tag missing">Missing ${m.missing}</span>
      `;
      list.appendChild(row);
    }
    pane.appendChild(list);
  }
}

// --- Chosen Champion dialog ---

export function renderChampionDialog(deck, coll, cdb, onPickChampion) {
  const subEl = document.getElementById('champion-dialog-sub');
  const listEl = document.getElementById('champion-list');
  const byId = cdb?.byId || new Map((cdb?.cards || []).map(c => [c.id, c]));
  const legend = deck.legendId ? byId.get(deck.legendId) : null;
  const tag = getChampionTag(legend, cdb);
  const ownedMap = ownershipByName(coll);
  const mainCounts = getMainCopiesByName(deck, cdb);
  const chosen = deck.chosenChampionId ? byId.get(deck.chosenChampionId) : null;
  const chosenKey = chosen ? normalizeCardName(chosen.name) : null;

  if (subEl) {
    subEl.textContent = legend
      ? `${legend.name} — pick a ${tag ? `${tag} ` : ''}Champion unit. It counts as 1 of your 40 main deck cards.`
      : 'Pick a Legend first.';
  }
  listEl.innerHTML = '';
  const candidates = getChampionCandidates(legend, cdb, coll);
  if (!candidates.length) {
    listEl.innerHTML = '<p class="empty">No Champion units found for this Legend.</p>';
    return;
  }

  for (const card of candidates) {
    const key = normalizeCardName(card.name);
    const owned = getOwnedCountForCard(card, ownedMap);
    const inDeck = mainCounts.get(key) || 0;
    const isSelected = key === chosenKey;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `champion-option ${isSelected ? 'selected' : ''}`;
    btn.innerHTML = `
      <img class="row-img" src="${escapeHtml(card.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(card.name)}" loading="lazy" />
      <div class="row-info">
        <div class="row-name">${escapeHtml(card.name)} ${buildOwnershipBadge(owned, Math.max(1, inDeck))}</div>
        <div class="row-meta">Energy ${card.energy ?? '—'} · Might ${card.might ?? '—'} · In deck: ${inDeck}</div>
        ${renderDomainPills(getCardDomains(card))}
      </div>
      ${isSelected ? '<span class="champion-check">✓ Chosen</span>' : ''}
    `;
    btn.addEventListener('click', () => onPickChampion(card));
    listEl.appendChild(btn);
  }
}

let scanResultTimer = null;

export function showScanResult(card, message, options = {}) {
  const box = document.getElementById('last-scan');
  if (!box) return;
  if (scanResultTimer) {
    clearTimeout(scanResultTimer);
    scanResultTimer = null;
  }
  if (!card) {
    box.innerHTML = `<div class="scan-result fail">${escapeHtml(message)}</div>`;
    return;
  }
  const undoBtn = options.onUndo
    ? '<button class="btn outline btn-sm" id="btn-undo-add" type="button">Undo</button>'
    : '';
  box.innerHTML = `
    <div class="scan-result ok">
      <img src="${escapeHtml(card.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(card.name)}" />
      <div class="scan-result-info">
        <div class="scan-name">${escapeHtml(card.name)}</div>
        <div class="scan-code">${escapeHtml(card.set.toUpperCase())} · ${escapeHtml(card.number)}</div>
      </div>
      <div class="scan-added">${escapeHtml(message || 'Added to collection')}</div>
      ${undoBtn}
    </div>
  `;
  if (options.onUndo) {
    box.querySelector('#btn-undo-add')?.addEventListener('click', options.onUndo);
  }
  scanResultTimer = setTimeout(
    () => {
      box.innerHTML = '';
      scanResultTimer = null;
    },
    options.onUndo ? 10000 : 4000
  );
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
