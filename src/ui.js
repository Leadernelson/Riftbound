import { removeCardFromCollection } from './db.js';
import { findCardById } from './cards.js';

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

export function renderDecks(results) {
  const list = document.getElementById('deck-list');
  const countEl = document.getElementById('deck-count');
  countEl.textContent = `${results.length} decks`;

  if (!results.length) {
    list.innerHTML = '<p class="empty">No decks available.</p>';
    return;
  }

  list.innerHTML = '';
  for (const d of results) {
    const el = document.createElement('div');
    el.className = `deck-row ${d.canBuild ? 'buildable' : 'partial'}`;
    const missingPct = 100 - d.completeness;
    el.innerHTML = `
      <div class="deck-header">
        <div class="deck-info">
          <div class="deck-name">${escapeHtml(d.name)}</div>
          <div class="deck-sub">${escapeHtml(d.legend)} · ${escapeHtml(d.archetype)}</div>
          <div class="deck-meta">${escapeHtml(d.placement || '')}</div>
        </div>
        <div class="deck-badge ${d.canBuild ? 'buildable' : 'partial'}">${d.canBuild ? 'Buildable now' : d.completeness + '% complete'}</div>
      </div>
      <div class="deck-progress">
        <div class="progress-track">
          <div class="progress-fill" style="width:${d.completeness}%"></div>
        </div>
        <div class="deck-stats">${d.ownedCount}/${d.totalCards} cards · ${d.missingCount} missing</div>
      </div>
      ${d.missingCards.length ? `<div class="deck-missing">Missing: ${d.missingCards.map(c=>escapeHtml(c)).join(', ')}</div>` : ''}
    `;
    list.appendChild(el);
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
      <img src="${card.image || '/placeholder.svg'}" alt="${card.name}" />
      <div class="scan-result-info">
        <div class="scan-name">${escapeHtml(card.name)}</div>
        <div class="scan-code">${card.set.toUpperCase()} · ${card.number}</div>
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
