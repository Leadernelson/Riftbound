import {
  openCollectionDB,
  addCardToCollection,
  removeCardFromCollection,
  getCollection,
  getDecks,
  saveDeck,
  deleteDeck,
  writeCollectionEntries
} from './db.js';
import { loadCardDB, findCardByOcr, parseOcr } from './cards.js';
import {
  serializeCollection,
  parseCollectionExport,
  serializeCollectionCSV
} from './collection-io.js';
import {
  exportDeckJSON,
  parseDeckExport,
  exportDecksJSON,
  buildDeckShareURL,
  readDeckFromHash
} from './deck-io.js';
import { shouldAutoAddSuggestion } from './scan-policy.js';
import {
  loadCardHashes,
  computeFrameDescriptor,
  bestVisualMatch,
  filterCardsByFacts,
  rankCardsWithinFacts,
  getCardDomains,
  computeStatProbe,
  readFactsFromProbe,
  DOMAINS as CARD_DOMAINS,
  FACT_NONE
} from './matcher.js';
import {
  exportDeckText,
  exportMissingText,
  applyRuneSplit,
  addCardToDeck,
  removeCardFromDeck,
  setChosenChampion,
  validateDeck,
  migrateDeck,
  createEmptyDeck
} from './decks.js';
import {
  getCollectionBuildOptions,
  getCollectionBuildSummary,
  getLegendOptions
} from './autobuild.js';
import {
  renderCollection,
  renderDecksList,
  renderBuildOptions,
  renderAutoBuildOptions,
  renderDeckEditorSummary,
  renderEditorDecklist,
  renderCardBrowser,
  renderEditorMissing,
  renderChampionDialog,
  showScanResult,
  setStatus,
  setRefs,
  escapeHtml
} from './ui.js';

let cardDB = null;
let hashDB = null;
let collection = []; // array of { ...card, count }
let decks = [];
let activeDeck = null;
let editorDirty = false;
let editorTab = 'cards';
let buildMode = 'new'; // 'new' | 'change'
let buildState = { query: '', filter: 'all' };
let legendOptions = [];
let pendingBuildReturn = false;
let lastDecksSubview = 'list'; // 'list' | 'build'
let noticeTimer = null;
const browserState = {
  type: 'All',
  query: '',
  ownedOnly: false,
  limit: 60
};
let scannerActive = false;
let videoStream = null;
let videoTrack = null;
let torchSupported = false;
let torchEnabled = localStorage.getItem('riftbound-torch') !== 'false';
let scanBusy = false;
let acceptingCard = false;
let currentTab = 'scan';

// Scan workflow: live viewfinder -> frozen frame review -> explicit add.
// Suggestions always come from confirmed Domain / Power / Might facts; visual
// similarity only orders the cards inside that fact bucket.
let scanState = 'live'; // 'live' | 'review'
let reviewState = null;
let lastAddedCard = null;
let rapidMode = localStorage.getItem('riftbound-rapid') === 'true';
let rapidAutoTimer = null;
let swReloading = false;

const DOMAIN_STORAGE_KEY = 'riftbound-domain';
const storedDomain = (() => {
  try {
    return localStorage.getItem(DOMAIN_STORAGE_KEY);
  } catch (_) {
    return null;
  }
})();
let userDomain = CARD_DOMAINS.includes(storedDomain) ? storedDomain : null;

const FRAME_W = 68;
const FRAME_H = 96;
const SCAN_SCALES = [0.9, 1.0, 1.1];
// Full-step offsets (±0.1) plus half steps (±0.05) on axes and diagonals,
// so off-center and diagonally shifted cards still land inside a crop.
const SCAN_OFFSETS = [
  [0, 0],
  [0, -0.1],
  [0, 0.1],
  [-0.1, 0],
  [0.1, 0],
  [-0.1, -0.1],
  [-0.1, 0.1],
  [0.1, -0.1],
  [0.1, 0.1],
  [0, -0.05],
  [0, 0.05],
  [-0.05, 0],
  [0.05, 0],
  [-0.05, -0.05],
  [-0.05, 0.05],
  [0.05, -0.05],
  [0.05, 0.05]
];

const video = document.getElementById('scanner-video');
const canvas = document.getElementById('scanner-canvas');
const viewfinder = document.getElementById('viewfinder');
const cardFrame = document.getElementById('card-frame');
const reviewOverlay = document.getElementById('review-overlay');
const reviewCanvas = document.getElementById('review-canvas');
const reviewPanel = document.getElementById('review-panel');
const powerChipsEl = document.getElementById('power-chips');
const mightChipsEl = document.getElementById('might-chips');
const suggestionListEl = document.getElementById('suggestion-list');
const suggestionsCountEl = document.getElementById('suggestions-count');
const domainPillsEl = document.getElementById('domain-pills');
const torchBtn = document.getElementById('btn-torch');
const scanBtn = document.getElementById('btn-scan');
const manualBtn = document.getElementById('btn-manual');
const manualDialog = document.getElementById('manual-dialog');
const manualInput = document.getElementById('manual-input');
const manualCancel = document.getElementById('btn-manual-cancel');
const manualAdd = document.getElementById('btn-manual-add');
const manualError = document.getElementById('manual-error');
const rescanBtn = document.getElementById('btn-rescan');

// Collection toolbar
const collectionSearchInput = document.getElementById('collection-search');
const collectionDomainSelect = document.getElementById('collection-domain');
const collectionTypeSelect = document.getElementById('collection-type');
const collectionSortSelect = document.getElementById('collection-sort');
const collectionExportJsonBtn = document.getElementById('collection-export-json');
const collectionExportCsvBtn = document.getElementById('collection-export-csv');
const collectionImportModeSelect = document.getElementById('collection-import-mode');
const collectionImportBtn = document.getElementById('collection-import');
const collectionImportFileInput = document.getElementById('collection-import-file');

// Deck toolbar / editor actions
const deckSearchInput = document.getElementById('deck-search');
const deckSortSelect = document.getElementById('deck-sort');
const deckExportAllBtn = document.getElementById('btn-export-all-decks');
const deckImportBtn = document.getElementById('btn-import-deck');
const deckImportFileInput = document.getElementById('deck-import-file');
const editorExportBtn = document.getElementById('btn-editor-export');
const editorShareBtn = document.getElementById('btn-editor-share');
const deckImportDialog = document.getElementById('deck-import-dialog');
const deckImportText = document.getElementById('deck-import-text');
const deckImportCancelBtn = document.getElementById('btn-deck-import-cancel');
const deckImportConfirmBtn = document.getElementById('btn-deck-import-confirm');
const deckImportError = document.getElementById('deck-import-error');

// Scanner rapid mode
const rapidBtn = document.getElementById('btn-rapid');
const scanAmbiguityEl = document.getElementById('scan-ambiguity');

// Service worker update banner
const swUpdateBanner = document.getElementById('sw-update-banner');
const swUpdateBtn = document.getElementById('btn-sw-update');

// Deck builder elements
const decksModeSwitch = document.getElementById('decks-mode-switch');
const btnModeSaved = document.getElementById('btn-mode-saved');
const btnModeBuild = document.getElementById('btn-mode-build');
const decksListView = document.getElementById('decks-list-view');
const buildView = document.getElementById('build-view');
const buildBackBtn = document.getElementById('btn-build-back');
const buildTitle = document.getElementById('build-title');
const buildSearchInput = document.getElementById('build-search');
const buildScanMoreBtn = document.getElementById('btn-scan-more');
const buildFilters = document.querySelectorAll('#build-filters .pill');
const deckEditorView = document.getElementById('deck-editor-view');
const newDeckBtn = document.getElementById('btn-new-deck');
const editorBackBtn = document.getElementById('btn-editor-back');
const editorNameInput = document.getElementById('editor-deck-name');
const editorSaveBtn = document.getElementById('btn-editor-save');
const editorCopyBtn = document.getElementById('btn-editor-copy');
const editorDeleteBtn = document.getElementById('btn-editor-delete');
const editorCardsPane = document.getElementById('editor-cards-pane');
const editorAddPane = document.getElementById('editor-add-pane');
const editorMissingPane = document.getElementById('editor-missing-pane');
const editorTabBtns = document.querySelectorAll('[data-editor-tab]');
const browserSearchInput = document.getElementById('browser-search');
const browserOwnedCheckbox = document.getElementById('browser-owned-only');
const browserTypePills = document.querySelectorAll('#browser-type-pills .pill');
const championDialog = document.getElementById('champion-dialog');
const championDialogError = document.getElementById('champion-dialog-error');
const championCancelBtn = document.getElementById('btn-champion-cancel');
const autoBuildView = document.getElementById('auto-build-view');
const btnAutoBuild = document.getElementById('btn-auto-build');
const btnAutoBack = document.getElementById('btn-auto-back');
const btnAutoScan = document.getElementById('btn-auto-scan');

// Tab navigation
const navButtons = document.querySelectorAll('.nav');
const panels = document.querySelectorAll('.panel');

function showTab(tabId) {
  // Guard unsaved editor changes when leaving the Decks tab
  if (currentTab === 'decks' && tabId !== 'decks' && activeDeck && editorDirty) {
    if (!confirm('You have unsaved changes to this deck. Leave without saving?')) return;
    activeDeck = null;
    editorDirty = false;
  }
  currentTab = tabId;
  navButtons.forEach(b => {
    b.ariaPressed = b.dataset.tab === tabId ? 'true' : 'false';
  });
  panels.forEach(p => {
    p.classList.toggle('active', p.id === `panel-${tabId}`);
  });
  if (tabId === 'collection') {
    pendingBuildReturn = false;
    setTorch(false, false);
    renderCollection(collection, cardDB);
  } else if (tabId === 'decks') {
    setTorch(false, false);
    if (activeDeck) renderActiveDeckEditor();
    else if (pendingBuildReturn) {
      pendingBuildReturn = false;
      showBuildView('new');
    } else if (cardDB && (decks.length === 0 || lastDecksSubview === 'build')) {
      showBuildView('new');
    } else showDecksListView();
  } else if (tabId === 'scan') {
    if (torchEnabled && torchSupported) setTorch(true, false);
    resumeScannerIfNeeded();
  }
}

navButtons.forEach(b => {
  b.addEventListener('click', () => {
    if (b.dataset.tab !== 'decks') pendingBuildReturn = false;
    showTab(b.dataset.tab);
  });
});

// --- Scan status & controls ---

function refreshScanStatus() {
  if (scanState === 'review' && reviewState) {
    const power =
      reviewState.power === null
        ? 'Any Power'
        : reviewState.power === FACT_NONE
          ? 'Power –'
          : `Power ${reviewState.power}`;
    const might =
      reviewState.might === null
        ? 'Any Might'
        : reviewState.might === FACT_NONE
          ? 'Might –'
          : `Might ${reviewState.might}`;
    setStatus(`Tap the right card — ${reviewState.domain} · ${power} · ${might}`);
    return;
  }
  if (!userDomain) {
    setStatus('Pick a domain to start scanning');
    return;
  }
  if (isStreamAlive()) {
    setStatus('Fit the whole card and tap Scan card');
    return;
  }
  setStatus('Camera unavailable — use manual entry', true);
}

function updateScanControls() {
  const reviewing = scanState === 'review';
  viewfinder?.classList.toggle('reviewing', reviewing);
  reviewOverlay?.classList.toggle('hidden', !reviewing);
  reviewPanel?.classList.toggle('hidden', !reviewing);
  if (scanBtn) {
    scanBtn.classList.toggle('hidden', reviewing);
    scanBtn.disabled = scanBusy || !userDomain;
    scanBtn.textContent = scanBusy ? 'Scanning…' : 'Scan card';
  }
  if (rescanBtn) rescanBtn.classList.toggle('hidden', !reviewing);
}

function updateDomainPills() {
  if (!domainPillsEl) return;
  domainPillsEl.querySelectorAll('.pill').forEach(pill => {
    const active = pill.dataset.domain === userDomain;
    pill.classList.toggle('active', active);
    pill.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

// --- Fact chips (Power / Might) ---

function getFactValues() {
  let max = 12;
  if (cardDB?.cards) {
    for (const c of cardDB.cards) {
      if (c.energy != null && c.energy > max) max = c.energy;
      if (c.might != null && c.might > max) max = c.might;
    }
  }
  return Array.from({ length: max + 1 }, (_, i) => i);
}

function buildFactChips() {
  const values = getFactValues();
  const build = (container, fact) => {
    if (!container) return;
    container.innerHTML = '';
    const items = [
      { value: null, label: 'Any', aria: 'Any' },
      ...values.map(v => ({ value: v, label: String(v), aria: String(v) })),
      { value: FACT_NONE, label: '–', aria: 'None' }
    ];
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fact-chip';
      btn.dataset.value = item.value === null ? 'any' : String(item.value);
      btn.textContent = item.label;
      btn.setAttribute('aria-label', `${fact === 'power' ? 'Power' : 'Might'} ${item.aria}`);
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => {
        if (!reviewState) return;
        reviewState[fact] = item.value;
        renderFactChips();
        updateReviewSuggestions();
        refreshScanStatus();
      });
      container.appendChild(btn);
    }
  };
  build(powerChipsEl, 'power');
  build(mightChipsEl, 'might');
}

function renderFactChips() {
  if (!reviewState) return;
  const mark = (container, value) => {
    if (!container) return;
    const key = value === null || value === undefined ? 'any' : String(value);
    container.querySelectorAll('.fact-chip').forEach(btn => {
      const active = btn.dataset.value === key;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  };
  mark(powerChipsEl, reviewState.power);
  mark(mightChipsEl, reviewState.might);
}

// --- Frozen-frame suggestions ---

function drawReviewFrame() {
  if (!reviewState?.snapshot || !reviewCanvas) return;
  const ctx = reviewCanvas.getContext('2d');
  if (!ctx) return;
  const W = 360;
  const H = 480;
  reviewCanvas.width = W;
  reviewCanvas.height = H;
  const src = reviewState.snapshot;
  const sw = src.width;
  const sh = src.height;
  const targetAspect = W / H;
  const srcAspect = sw / sh;
  let sx = 0;
  let sy = 0;
  let cw = sw;
  let ch = sh;
  if (srcAspect > targetAspect) {
    cw = sh * targetAspect;
    sx = (sw - cw) / 2;
  } else {
    ch = sw / targetAspect;
    sy = (sh - ch) / 2;
  }
  ctx.drawImage(src, sx, sy, cw, ch, 0, 0, W, H);
}

function suggestionFactLine(card) {
  const parts = [card.type];
  const domains = getCardDomains(card);
  if (domains.length) parts.push(domains.join('/'));
  parts.push(card.energy != null ? `Power ${card.energy}` : 'Power –');
  parts.push(card.might != null ? `Might ${card.might}` : 'Might –');
  return parts.filter(Boolean).join(' · ');
}

function renderSuggestions(items) {
  if (!suggestionListEl) return;
  suggestionListEl.innerHTML = '';
  if (!items.length) {
    suggestionListEl.innerHTML =
      '<p class="suggestion-empty">No cards match these facts — adjust Power, Might or Domain.</p>';
    return;
  }
  items.forEach((item, index) => {
    const c = item.card;
    const isBest = index === 0;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'suggestion-card' + (isBest ? ' best' : '');
    btn.dataset.cardId = c.id;
    btn.title = `${Math.round(item.confidence * 100)}% visual match`;
    btn.innerHTML = `
      <img src="${escapeHtml(c.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="" loading="lazy" />
      <span class="suggestion-info">
        <span class="suggestion-name">${escapeHtml(c.name)}</span>
        <span class="suggestion-meta">${escapeHtml(c.set.toUpperCase())} ${escapeHtml(c.number)}</span>
        <span class="suggestion-facts">${escapeHtml(suggestionFactLine(c))}</span>
      </span>
      <span class="suggestion-right">
        ${isBest ? '<span class="suggestion-best-tag">Best match</span>' : ''}
        <span class="suggestion-match">${Math.round(item.confidence * 100)}%</span>
      </span>
    `;
    btn.addEventListener('click', () => {
      if (acceptingCard) return;
      addSuggestedCard(c);
    });
    suggestionListEl.appendChild(btn);
  });
}

function updateReviewSuggestions() {
  if (!reviewState || !cardDB || !hashDB) return;
  const facts = {
    domain: reviewState.domain,
    power: reviewState.power,
    might: reviewState.might
  };
  const bucket = filterCardsByFacts(cardDB.cards, facts);
  const ranked = rankCardsWithinFacts(hashDB, reviewState.descriptor, bucket);
  reviewState.suggestions = ranked;
  if (suggestionsCountEl) {
    suggestionsCountEl.textContent = ranked.length === 1 ? '1 card' : `${ranked.length} cards`;
  }
  renderSuggestions(ranked);
  if (scanAmbiguityEl) {
    const note =
      ranked.length > 1 && ranked[0].margin < 0.06
        ? 'Multiple cards share these facts — check Power/Might before adding.'
        : '';
    scanAmbiguityEl.textContent = note;
    scanAmbiguityEl.classList.toggle('hidden', !note);
  }
  if (rapidMode && ranked.length === 1 && shouldAutoAddSuggestion(ranked)) {
    if (rapidAutoTimer) clearTimeout(rapidAutoTimer);
    rapidAutoTimer = setTimeout(() => {
      if (scanState !== 'review' || acceptingCard) return;
      if (!shouldAutoAddSuggestion(reviewState?.suggestions || [])) return;
      const card = reviewState.suggestions[0]?.card;
      if (card) addSuggestedCard(card, { auto: true });
    }, 250);
  }
}

function playAddFeedback() {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.08);
    osc.onended = () => ctx.close().catch(() => {});
  } catch (_) {}
}

async function addSuggestedCard(card, options = {}) {
  if (acceptingCard || !card) return;
  acceptingCard = true;
  try {
    await addCardToCollection(collection, card);
    lastAddedCard = card;
    renderCollection(collection, cardDB);
    const message = options.auto ? 'Auto-added (rapid mode)' : 'Added to collection';
    showScanResult(card, message, { onUndo: undoLastAdd });
    if (options.auto) {
      try {
        navigator.vibrate?.([30, 40, 30]);
      } catch (_) {}
      playAddFeedback();
    }
    cardFrame?.classList.add('matched');
    setTimeout(() => cardFrame?.classList.remove('matched'), 850);
    returnToLive();
    setStatus(`Added ${card.name} — scan the next card`);
  } catch (e) {
    console.error('Could not add card:', e);
    setStatus('Could not add that card', true);
  } finally {
    acceptingCard = false;
  }
}

async function undoLastAdd() {
  const card = lastAddedCard;
  if (!card) return;
  lastAddedCard = null;
  try {
    await removeCardFromCollection(collection, card.id);
    renderCollection(collection, cardDB);
    const box = document.getElementById('last-scan');
    if (box) box.innerHTML = '';
    setStatus(`Removed one ${card.name}`);
  } catch (e) {
    console.error('Could not undo add:', e);
    lastAddedCard = card;
    setStatus('Could not undo that add', true);
  }
}

function returnToLive() {
  scanState = 'live';
  reviewState = null;
  if (reviewPanel) reviewPanel.classList.add('hidden');
  if (suggestionListEl) suggestionListEl.innerHTML = '';
  updateScanControls();
  if (currentTab === 'scan' && !document.hidden) {
    if (!isStreamAlive()) {
      setStatus('Restarting camera…');
      startCamera().catch(() => {});
    } else {
      if (video.paused) video.play().catch(() => {});
      refreshScanStatus();
    }
  }
}

// --- Camera ---

function updateTorchUI() {
  if (!torchBtn) return;
  torchBtn.classList.toggle('hidden', !torchSupported);
  torchBtn.setAttribute('aria-pressed', torchEnabled ? 'true' : 'false');
  torchBtn.textContent = torchEnabled ? 'Flash on' : 'Flash off';
}

async function setTorch(on, persistPreference = true) {
  if (persistPreference) {
    torchEnabled = Boolean(on);
    try {
      localStorage.setItem('riftbound-torch', torchEnabled ? 'true' : 'false');
    } catch (_) {}
  }
  updateTorchUI();
  if (!torchSupported || !videoTrack || videoTrack.readyState !== 'live') return;
  try {
    await videoTrack.applyConstraints({ advanced: [{ torch: Boolean(on) }] });
  } catch (e) {
    console.warn('Could not toggle flash:', e);
    if (on) {
      torchEnabled = false;
      updateTorchUI();
      setStatus('Flash unavailable on this device', true);
    }
  }
}

torchBtn?.addEventListener('click', () => {
  setTorch(!torchEnabled, true);
});

async function configureCameraTrack(track) {
  torchSupported = false;
  if (!track || !track.getCapabilities || !track.applyConstraints) {
    updateTorchUI();
    return;
  }
  try {
    const caps = track.getCapabilities();
    torchSupported = Boolean(caps.torch);
    updateTorchUI();

    const advanced = {};
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      advanced.focusMode = 'continuous';
    }
    if (torchSupported && torchEnabled && currentTab === 'scan' && !document.hidden) {
      advanced.torch = true;
    }
    if (Object.keys(advanced).length) {
      await track.applyConstraints({ advanced: [advanced] });
    }
  } catch (e) {
    console.warn('Could not apply camera focus/torch constraints:', e);
    updateTorchUI();
  }
}

async function triggerRefocus(e) {
  if (scanState === 'review') return;
  if (!videoTrack || !videoTrack.getCapabilities || !videoTrack.applyConstraints) return;
  try {
    const caps = videoTrack.getCapabilities();
    const advanced = {};
    if (Array.isArray(caps.focusMode)) {
      if (caps.focusMode.includes('single-shot')) advanced.focusMode = 'single-shot';
      else if (caps.focusMode.includes('continuous')) advanced.focusMode = 'continuous';
    }
    if (e && viewfinder) {
      const rect = viewfinder.getBoundingClientRect();
      if (rect.width && rect.height) {
        const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        if (caps.pointsOfInterest) advanced.pointsOfInterest = [{ x, y }];
      }
    }
    if (Object.keys(advanced).length) {
      await videoTrack.applyConstraints({ advanced: [advanced] });
      setStatus('Focusing…');
      setTimeout(() => {
        if (advanced.focusMode === 'single-shot' && caps.focusMode.includes('continuous')) {
          videoTrack?.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
        }
        if (!scanBusy && scanState === 'live') refreshScanStatus();
      }, 1200);
    }
  } catch (err) {
    console.warn('Refocus failed:', err);
  }
}

viewfinder?.addEventListener('click', triggerRefocus);

function isStreamAlive() {
  return Boolean(
    scannerActive &&
    videoStream &&
    videoStream.active &&
    videoTrack &&
    videoTrack.readyState === 'live'
  );
}

function cleanupCameraStream() {
  if (videoStream) {
    videoStream.getTracks().forEach(t => {
      try {
        t.stop();
      } catch (_) {}
    });
    videoStream = null;
  }
  videoTrack = null;
  video.srcObject = null;
  scannerActive = false;
}

async function startCamera() {
  if (isStreamAlive()) {
    if (video.paused) await video.play().catch(() => {});
    return true;
  }
  if (videoStream || scannerActive) cleanupCameraStream();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    if (scanState === 'live' && !scanBusy) {
      setStatus('Camera unavailable — use manual entry', true);
    }
    return false;
  }
  try {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        },
        audio: false
      });
    } catch (_) {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
    }
    videoStream = stream;
    videoTrack = stream.getVideoTracks()[0] || null;
    if (videoTrack) {
      videoTrack.addEventListener('ended', () => {
        console.warn('Camera track ended — will restart on resume');
        cleanupCameraStream();
        if (!document.hidden && currentTab === 'scan') {
          startCamera().catch(() => {});
        }
      });
    }
    video.srcObject = stream;
    scannerActive = true;
    if (video.readyState < 1) {
      await new Promise(resolve => {
        video.onloadedmetadata = resolve;
      });
    }
    await video.play().catch(() => {});
    await configureCameraTrack(videoTrack);
    if (!scanBusy && scanState === 'live') refreshScanStatus();
    return true;
  } catch (e) {
    console.error(e);
    if (scanState === 'live' && !scanBusy) {
      setStatus('Camera unavailable — use manual entry', true);
    }
    return false;
  }
}

function stopCamera() {
  cleanupCameraStream();
}

// --- Frame capture & fact-bucket ranking ---

function getCardCropGeometry() {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;

  const vfRect = viewfinder.getBoundingClientRect();
  const frameRect = cardFrame.getBoundingClientRect();
  if (!vfRect.width || !vfRect.height || !frameRect.width || !frameRect.height) return null;

  const vw = video.videoWidth;
  const vh = video.videoHeight;

  const renderScale = Math.max(vfRect.width / vw, vfRect.height / vh);
  const renderedW = vw * renderScale;
  const renderedH = vh * renderScale;
  const renderOffsetX = (renderedW - vfRect.width) / 2;
  const renderOffsetY = (renderedH - vfRect.height) / 2;

  const rawSx = (frameRect.left - vfRect.left + renderOffsetX) / renderScale;
  const rawSy = (frameRect.top - vfRect.top + renderOffsetY) / renderScale;
  const rawSw = frameRect.width / renderScale;
  const rawSh = frameRect.height / renderScale;

  const inset = hashDB?.inset ?? 0.04;
  const sx = Math.max(0, rawSx + rawSw * inset);
  const sy = Math.max(0, rawSy + rawSh * inset);
  const sw = Math.min(vw - sx, rawSw * (1 - inset * 2));
  const sh = Math.min(vh - sy, rawSh * (1 - inset * 2));
  if (sw < 16 || sh < 16) return null;
  return { vw, vh, sx, sy, sw, sh };
}

function getTransformedCrop(geom, cropScale, offX, offY) {
  // Base card region (inset-adjusted). Apply scale (distance) and offset
  // (off-center framing) around its center, clamped to video bounds.
  const centerX = geom.sx + geom.sw / 2;
  const centerY = geom.sy + geom.sh / 2;
  const cw = geom.sw * cropScale;
  const ch = geom.sh * cropScale;
  const cx = Math.max(0, Math.min(geom.vw - cw, centerX - cw / 2 + offX * cw));
  const cy = Math.max(0, Math.min(geom.vh - ch, centerY - ch / 2 + offY * ch));
  if (cw < 16 || ch < 16) return null;
  return { cx, cy, cw, ch };
}

function captureSnapshot() {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
  const snap = document.createElement('canvas');
  snap.width = video.videoWidth;
  snap.height = video.videoHeight;
  const ctx = snap.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, snap.width, snap.height);
  return snap;
}

// Crop strictly to .card-frame (with matching inset), accounting for object-fit: cover.
// cropScale: distance tolerance (0.9/1.0/1.1 around the card-frame region).
// offX/offY: off-center framing tolerance as a fraction of crop size (-0.1..0.1).
function captureCardFrameRgba(source, geom, cropScale = 1, offX = 0, offY = 0) {
  const rect = getTransformedCrop(geom, cropScale, offX, offY);
  if (!rect) return null;

  canvas.width = FRAME_W;
  canvas.height = FRAME_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, rect.cx, rect.cy, rect.cw, rect.ch, 0, 0, FRAME_W, FRAME_H);
  return ctx.getImageData(0, 0, FRAME_W, FRAME_H).data;
}

// Draw one inset-normalized box from a crop transform into a small RGBA patch
// for reading the printed Power/Might numbers.
function captureNormalizedBox(source, geom, transform, box, outW, outH) {
  const rect = getTransformedCrop(geom, transform.scale, transform.offX, transform.offY);
  if (!rect) return null;
  const bx = rect.cx + box.u0 * rect.cw;
  const by = rect.cy + box.v0 * rect.ch;
  const bw = (box.u1 - box.u0) * rect.cw;
  const bh = (box.v1 - box.v0) * rect.ch;
  const x = Math.max(0, Math.floor(bx));
  const y = Math.max(0, Math.floor(by));
  const right = Math.min(geom.vw, Math.ceil(bx + bw));
  const bottom = Math.min(geom.vh, Math.ceil(by + bh));
  const sw = right - x;
  const sh = bottom - y;
  if (sw < 4 || sh < 4) return null;
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, x, y, sw, sh, 0, 0, outW, outH);
  return { rgba: ctx.getImageData(0, 0, outW, outH).data, width: outW, height: outH };
}

function captureStatProbe(source, geom, transform) {
  const stat = hashDB?.stat;
  if (!stat || !transform) return null;
  const pad = stat.pad ?? 4;
  const paddedBox = (box, patchW, patchH) => {
    const padU = ((box.u1 - box.u0) * pad) / patchW;
    const padV = ((box.v1 - box.v0) * pad) / patchH;
    return { u0: box.u0 - padU, v0: box.v0 - padV, u1: box.u1 + padU, v1: box.v1 + padV };
  };
  const might = captureNormalizedBox(
    source,
    geom,
    transform,
    paddedBox(stat.boxes.might, stat.mw, stat.mh),
    stat.mw + pad * 2,
    stat.mh + pad * 2
  );
  const power = captureNormalizedBox(
    source,
    geom,
    transform,
    paddedBox(stat.boxes.power, stat.pw, stat.ph),
    stat.pw + pad * 2,
    stat.ph + pad * 2
  );
  if (!might || !power) return null;
  return computeStatProbe(stat, { might, power });
}

function findBestVisualCrop(snapshot, geom) {
  let best = null;
  for (const scale of SCAN_SCALES) {
    for (const [offX, offY] of SCAN_OFFSETS) {
      const rgba = captureCardFrameRgba(snapshot, geom, scale, offX, offY);
      if (!rgba) continue;
      const descriptor = computeFrameDescriptor(rgba, FRAME_W, FRAME_H);
      const top = bestVisualMatch(hashDB, descriptor);
      if (top && (!best || top.confidence > best.confidence)) {
        best = { descriptor, transform: { scale, offX, offY }, confidence: top.confidence };
        if (best.confidence >= 0.95) return best;
      }
    }
  }
  return best;
}

async function scanNow() {
  if (scanBusy) return;
  if (!userDomain) {
    setStatus('Pick a domain to start scanning', true);
    updateScanControls();
    return;
  }
  if (!cardDB || !hashDB) {
    setStatus('Card database still loading — try again in a moment.', true);
    return;
  }
  scanBusy = true;
  updateScanControls();
  setStatus('Scanning…');
  try {
    if (!isStreamAlive()) {
      const ok = await startCamera();
      if (!ok) return;
    }
    if (video.paused) await video.play().catch(() => {});
    if (!video.videoWidth || video.readyState < 2) {
      await new Promise(resolve => {
        const done = () => resolve();
        video.addEventListener('loadeddata', done, { once: true });
        setTimeout(done, 600);
      });
    }
    const snapshot = captureSnapshot();
    const geom = getCardCropGeometry();
    if (!snapshot || !geom) {
      setStatus('Camera frame not ready — try again', true);
      return;
    }
    const best = findBestVisualCrop(snapshot, geom);
    if (!best) {
      setStatus('Could not read the frame — try again', true);
      return;
    }
    const probe = captureStatProbe(snapshot, geom, best.transform);
    const domainCards = filterCardsByFacts(cardDB.cards, { domain: userDomain });
    const domainEntries = domainCards.map(c => hashDB.byId.get(c.id)).filter(Boolean);
    const read = probe
      ? readFactsFromProbe(probe, domainEntries, cardDB)
      : { power: null, might: null };
    reviewState = {
      snapshot,
      geom,
      descriptor: best.descriptor,
      transform: best.transform,
      probe,
      domain: userDomain,
      power: read.power ? read.power.value : null,
      might: read.might ? read.might.value : null,
      suggestions: []
    };
    scanState = 'review';
    drawReviewFrame();
    renderFactChips();
    updateReviewSuggestions();
    updateScanControls();
    refreshScanStatus();
  } catch (e) {
    console.error('Scan error:', e);
    setStatus('Scanner error — try again', true);
  } finally {
    scanBusy = false;
    updateScanControls();
  }
}

scanBtn?.addEventListener('click', () => {
  scanNow();
});

rapidBtn?.addEventListener('click', () => {
  rapidMode = !rapidMode;
  try {
    localStorage.setItem('riftbound-rapid', rapidMode ? 'true' : 'false');
  } catch (_) {}
  rapidBtn.setAttribute('aria-pressed', rapidMode ? 'true' : 'false');
  rapidBtn.textContent = rapidMode ? 'Rapid: on' : 'Rapid: off';
  setEditorNotice?.(rapidMode ? 'Rapid scan on' : 'Rapid scan off');
});

rescanBtn?.addEventListener('click', () => {
  returnToLive();
});

// --- Manual Entry ---

manualBtn?.addEventListener('click', () => {
  if (scanState === 'review') returnToLive();
  manualInput.value = '';
  manualError.classList.add('hidden');
  manualDialog.showModal();
});
manualCancel.addEventListener('click', () => manualDialog.close());

manualDialog.addEventListener('close', () => {
  if (currentTab === 'scan' && !scanBusy) refreshScanStatus();
});

// --- Domain selector (explicit, required, persisted) ---

domainPillsEl?.querySelectorAll('.pill').forEach(pill => {
  pill.addEventListener('click', () => {
    const domain = pill.dataset.domain;
    if (!CARD_DOMAINS.includes(domain) || domain === userDomain) return;
    userDomain = domain;
    try {
      localStorage.setItem(DOMAIN_STORAGE_KEY, domain);
    } catch (_) {}
    updateDomainPills();
    updateScanControls();
    if (scanState === 'review' && reviewState) {
      reviewState.domain = domain;
      renderFactChips();
      updateReviewSuggestions();
      refreshScanStatus();
    } else {
      refreshScanStatus();
    }
  });
});

updateDomainPills();
updateTorchUI();
updateScanControls();
if (rapidBtn) {
  rapidBtn.setAttribute('aria-pressed', rapidMode ? 'true' : 'false');
  rapidBtn.textContent = rapidMode ? 'Rapid: on' : 'Rapid: off';
}

manualAdd.addEventListener('click', async () => {
  if (!cardDB) {
    manualError.textContent = 'Card database still loading — try again in a moment.';
    manualError.classList.remove('hidden');
    return;
  }
  const raw = manualInput.value.trim();
  if (!raw) return;
  const knownSets = new Set(cardDB.bySet.keys());
  const parsed = parseOcr(raw, knownSets) || parseOcr(raw);
  if (!parsed) {
    manualError.textContent = 'Use format like OGN 30 or OGN-030/298';
    manualError.classList.remove('hidden');
    return;
  }
  const card = findCardByOcr(cardDB, parsed);
  if (!card) {
    manualError.textContent = 'No card matched that code.';
    manualError.classList.remove('hidden');
    return;
  }
  await addCardToCollection(collection, card);
  manualDialog.close();
  renderCollection(collection, cardDB);
  showTab('collection');
});

// --- Deck Builder ---

function setEditorNotice(message, isError = false) {
  const el = document.getElementById('editor-notice');
  if (!el) return;
  if (noticeTimer) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
  }
  if (!message) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.textContent = message;
  el.classList.remove('hidden');
  el.classList.toggle('error', Boolean(isError));
  el.setAttribute('role', isError ? 'alert' : 'status');
  noticeTimer = setTimeout(() => {
    el.classList.add('hidden');
    el.textContent = '';
    noticeTimer = null;
  }, 3500);
}

function updateDirtyUi() {
  editorSaveBtn.disabled = !editorDirty;
  editorSaveBtn.title = editorDirty ? 'Save deck' : 'No unsaved changes';
  document.getElementById('editor-unsaved')?.classList.toggle('hidden', !editorDirty);
}

function markDirty() {
  editorDirty = true;
  updateDirtyUi();
}

function computeLegendOptions() {
  if (!cardDB) return [];
  return getLegendOptions(cardDB, collection);
}

function syncModeSwitch(visible) {
  decksModeSwitch.classList.toggle('hidden', !visible);
}

function showDecksListView() {
  activeDeck = null;
  editorDirty = false;
  lastDecksSubview = 'list';
  buildView.classList.add('hidden');
  deckEditorView.classList.add('hidden');
  decksListView.classList.remove('hidden');
  syncModeSwitch(true);
  btnModeSaved.classList.add('active');
  btnModeBuild.classList.remove('active');
  if (cardDB) refreshDecksListView();
}

function renderRecommendedBuilds() {
  if (!cardDB) return;
  const summary = getCollectionBuildSummary(cardDB, collection);
  const options = getCollectionBuildOptions(cardDB, collection, 3);
  renderAutoBuildOptions(
    options,
    { summary, noOwnedLegends: summary.ownedLegends === 0 },
    handlePickBuildOption,
    () => {
      pendingBuildReturn = true;
      showTab('scan');
    },
    () => showLegendsBuildView('new')
  );
}

function showRecommendedBuilds() {
  if (!cardDB) return;
  buildView.classList.add('hidden');
  autoBuildView.classList.remove('hidden');
  syncModeSwitch(true);
  btnModeSaved.classList.remove('active');
  btnModeBuild.classList.add('active');
  renderRecommendedBuilds();
}

function showLegendsBuildView(mode = 'new') {
  autoBuildView.classList.add('hidden');
  buildView.classList.remove('hidden');
  buildBackBtn.classList.toggle('hidden', mode !== 'change');
  buildTitle.textContent = mode === 'change' ? 'Change Legend' : 'Build from your collection';
  buildSearchInput.value = buildState.query;
  buildFilters.forEach(p => {
    const active = p.dataset.filter === buildState.filter;
    p.classList.toggle('active', active);
    p.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  if (!cardDB) {
    legendOptions = [];
    document.getElementById('build-list').innerHTML = '<p class="empty">Loading card database…</p>';
    return;
  }
  legendOptions = computeLegendOptions();
  renderBuildOptions(legendOptions, buildState, handlePickBuildOption);
}

function showBuildView(mode = 'new') {
  buildMode = mode;
  lastDecksSubview = 'build';
  decksListView.classList.add('hidden');
  deckEditorView.classList.add('hidden');
  syncModeSwitch(true);
  btnModeSaved.classList.remove('active');
  btnModeBuild.classList.add('active');

  if (!cardDB) {
    buildView.classList.remove('hidden');
    autoBuildView.classList.add('hidden');
    buildBackBtn.classList.toggle('hidden', mode !== 'change');
    buildTitle.textContent = mode === 'change' ? 'Change Legend' : 'Build from your collection';
    document.getElementById('build-list').innerHTML = '<p class="empty">Loading card database…</p>';
    return;
  }

  const summary = getCollectionBuildSummary(cardDB, collection);
  if (mode === 'new' && summary.ownedLegends === 0) showRecommendedBuilds();
  else showLegendsBuildView(mode);
}

function handlePickBuildOption(opt) {
  if (!opt?.legend || !cardDB) return;

  if (buildMode === 'change' && activeDeck) {
    const ok = confirm(
      `Rebuild "${activeDeck.name || 'this deck'}" for ${opt.legend.name} from your collection?\n\n` +
        'This replaces the current Legend, Main Deck, Runes and Battlefields with a fresh suggestion.'
    );
    if (!ok) return;
    const proposal = opt.deck;
    activeDeck.legendId = proposal.legendId;
    activeDeck.chosenChampionId = proposal.chosenChampionId;
    activeDeck.mainDeck = proposal.mainDeck;
    activeDeck.runeDeck = proposal.runeDeck;
    activeDeck.battlefields = proposal.battlefields;
    markDirty();
    buildView.classList.add('hidden');
    autoBuildView.classList.add('hidden');
    deckEditorView.classList.remove('hidden');
    syncModeSwitch(false);
    resetBrowserState('All');
    editorTab = 'cards';
    renderActiveDeckEditor();
    setEditorNotice(
      `Rebuilt for ${opt.legend.name} — ` +
        (opt.ownership.missingCount
          ? `${opt.ownership.missingCount} cards missing from your collection.`
          : 'you own every card.') +
        ' Not saved yet.' +
        (opt.ownedLegend ? '' : " The suggested Legend is not owned — you'll need it to play.")
    );
    return;
  }

  // New suggestion: never written to IndexedDB until the user taps Save.
  activeDeck = structuredClone ? structuredClone(opt.deck) : JSON.parse(JSON.stringify(opt.deck));
  activeDeck.name = opt.legend.name;
  activeDeck.updatedAt = Date.now();
  editorDirty = true;
  editorTab = 'cards';
  resetBrowserState('All');
  buildView.classList.add('hidden');
  autoBuildView.classList.add('hidden');
  decksListView.classList.add('hidden');
  deckEditorView.classList.remove('hidden');
  syncModeSwitch(false);
  renderActiveDeckEditor();
  setEditorNotice(
    (opt.ownership.missingCount
      ? `Suggested build for ${opt.legend.name} — ${opt.ownership.missingCount} cards missing from your collection. Review and Save.`
      : `Suggested build for ${opt.legend.name} — all cards owned. Review and Save.`) +
      (opt.ownedLegend ? '' : " The suggested Legend is not owned — you'll need it to play.")
  );
  if (!activeDeck.chosenChampionId) openChampionDialog(true);
}

function resetBrowserState(initialType = 'All') {
  browserState.type = initialType;
  browserState.query = '';
  browserState.ownedOnly = false;
  browserState.limit = 60;
  browserSearchInput.value = '';
  browserOwnedCheckbox.checked = false;
  browserTypePills.forEach(p => {
    const active = p.dataset.type === browserState.type;
    p.classList.toggle('active', active);
    p.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function jumpToSlot(slot) {
  if (slot === 'legend') {
    if (!cardDB) return;
    showBuildView('change');
    return;
  }
  const typeMap = { main: 'All', rune: 'Rune', battlefield: 'Battlefield' };
  browserState.type = typeMap[slot] || 'All';
  browserState.limit = 60;
  browserTypePills.forEach(p => {
    const active = p.dataset.type === browserState.type;
    p.classList.toggle('active', active);
    p.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  setEditorTab('add');
}

function setEditorTab(tab) {
  editorTab = tab;
  editorTabBtns.forEach(btn => btn.classList.toggle('active', btn.dataset.editorTab === tab));
  if (activeDeck) renderActiveDeckEditor();
}

function renderActiveDeckEditor() {
  if (!activeDeck || !cardDB) return;
  const panes = [editorCardsPane, editorAddPane, editorMissingPane];
  const active = document.activeElement;
  const activeLabel =
    active && panes.some(p => p && p.contains(active)) ? active.getAttribute('aria-label') : null;
  editorNameInput.value = activeDeck.name || '';
  renderDeckEditorSummary(activeDeck, collection, cardDB, {
    dirty: editorDirty,
    onChooseChampion: () => openChampionDialog(),
    onChipClick: jumpToSlot
  });
  renderEditorDecklist(activeDeck, collection, cardDB, {
    onChangeCard: handleDeckCardChange,
    onBlockedAdd: handleBlockedAdd,
    onJumpToSlot: jumpToSlot,
    onChooseChampion: () => openChampionDialog()
  });
  if (editorTab === 'add') {
    renderCardBrowser(activeDeck, collection, cardDB, browserState, {
      onChangeCard: handleDeckCardChange,
      onBlockedAdd: handleBlockedAdd,
      onShowMore: handleShowMoreCards,
      onRuneSplit: handleRuneSplit
    });
  } else if (editorTab === 'missing') {
    renderEditorMissing(activeDeck, collection, cardDB, handleCopyMissingList);
  }
  editorCardsPane.classList.toggle('hidden', editorTab !== 'cards');
  editorAddPane.classList.toggle('hidden', editorTab !== 'add');
  editorMissingPane.classList.toggle('hidden', editorTab !== 'missing');
  updateDirtyUi();
  if (activeLabel) {
    let target = null;
    for (const p of panes) {
      if (!p || p.classList.contains('hidden')) continue;
      target = [...p.querySelectorAll('button')].find(
        b => b.getAttribute('aria-label') === activeLabel
      );
      if (target) break;
    }
    if (target) target.focus();
  }
}

function openDeckEditor(deckId, initialTab = 'cards') {
  const found = decks.find(d => d.id === deckId);
  if (!found || !cardDB) return;
  activeDeck = structuredClone ? structuredClone(found) : JSON.parse(JSON.stringify(found));
  editorDirty = false;
  editorTab = initialTab;
  resetBrowserState('All');
  buildView.classList.add('hidden');
  decksListView.classList.add('hidden');
  deckEditorView.classList.remove('hidden');
  syncModeSwitch(false);
  setEditorNotice('');
  renderActiveDeckEditor();
  if (!activeDeck.chosenChampionId) {
    openChampionDialog(true);
  }
}

function handleShowMoreCards() {
  browserState.limit += 60;
  if (activeDeck) renderActiveDeckEditor();
}

function handleBlockedAdd(card, reason) {
  if (!card) return;
  setEditorNotice(`Can't add ${card.name}: ${reason || 'not allowed in this deck'}`, true);
}

function handleDeckCardChange(card, slot, delta) {
  if (!activeDeck || !card || !cardDB) return;
  if (slot === 'legend') {
    jumpToSlot('legend');
    return;
  }
  if (delta > 0) {
    const res = addCardToDeck(activeDeck, card, cardDB);
    if (!res.ok) {
      setEditorNotice(`Can't add ${card.name}: ${res.reason}`, true);
      return;
    }
    markDirty();
    renderActiveDeckEditor();
  } else if (delta < 0) {
    removeCardFromDeck(activeDeck, card, cardDB);
    markDirty();
    renderActiveDeckEditor();
  }
}

function handleRuneSplit(dA, cA, dB, cB) {
  if (!activeDeck || !cardDB) return;
  applyRuneSplit(activeDeck, dA, cA, dB, cB, cardDB, collection);
  markDirty();
  renderActiveDeckEditor();
}

async function saveActiveDeck() {
  if (!activeDeck || !cardDB) return;
  editorSaveBtn.disabled = true;
  activeDeck.name = (editorNameInput.value || '').trim() || 'Untitled Deck';
  editorNameInput.value = activeDeck.name;
  try {
    const saved = await saveDeck(activeDeck);
    activeDeck = structuredClone ? structuredClone(saved) : JSON.parse(JSON.stringify(saved));
    const idx = decks.findIndex(d => d.id === saved.id);
    if (idx >= 0) decks[idx] = saved;
    else decks.unshift(saved);
    decks.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    editorDirty = false;
    renderActiveDeckEditor();
    const val = validateDeck(saved, cardDB);
    const label = val.legal ? 'Legal ✓' : val.errors.length ? 'Illegal' : 'Incomplete';
    setEditorNotice(`Saved — ${label}`);
  } catch (e) {
    console.error('Failed to save deck:', e);
    updateDirtyUi();
    setEditorNotice('Could not save deck. Try again.', true);
  }
}

function tryLeaveEditor() {
  if (!activeDeck) {
    showDecksListView();
    return true;
  }
  if (editorDirty && !confirm('You have unsaved changes to this deck. Leave without saving?')) {
    return false;
  }
  activeDeck = null;
  editorDirty = false;
  setEditorNotice('');
  showDecksListView();
  return true;
}

async function deleteActiveDeck() {
  if (!activeDeck) return;
  const id = activeDeck.id;
  const exists = decks.some(d => d.id === id);
  const question = exists
    ? `Delete "${activeDeck.name || 'this deck'}"? This cannot be undone.`
    : 'Discard this unsaved deck?';
  if (!confirm(question)) return;
  if (exists) {
    try {
      await deleteDeck(id);
    } catch (e) {
      console.error('Could not delete deck:', e);
      setEditorNotice('Could not delete deck. Try again.', true);
      return;
    }
    decks = decks.filter(d => d.id !== id);
  }
  activeDeck = null;
  editorDirty = false;
  setEditorNotice('');
  showDecksListView();
}

async function copyToClipboard(text, successMessage, button = null) {
  try {
    await navigator.clipboard.writeText(text);
    setEditorNotice(successMessage);
    if (button) {
      const prev = button.textContent;
      button.textContent = 'Copied!';
      setTimeout(() => {
        button.textContent = prev;
      }, 1500);
    }
  } catch (_) {
    prompt('Copy:', text);
  }
}

function handleCopyDeck() {
  if (!activeDeck || !cardDB) return;
  copyToClipboard(exportDeckText(activeDeck, cardDB), 'Deck list copied', editorCopyBtn);
}

function handleCopyMissingList() {
  if (!activeDeck || !cardDB) return;
  copyToClipboard(exportMissingText(activeDeck, collection, cardDB), 'Missing list copied');
}

function openChampionDialog(required = false) {
  if (!activeDeck || !cardDB) return;
  championDialogError.classList.add('hidden');
  championDialogError.textContent = '';
  championDialog.dataset.required = required ? 'true' : 'false';
  renderChampionDialog(activeDeck, collection, cardDB, handlePickChampion);
  if (!championDialog.open) championDialog.showModal();
}

function handlePickChampion(card) {
  if (!activeDeck || !card || !cardDB) return;
  const res = setChosenChampion(activeDeck, card, cardDB);
  if (!res.ok) {
    championDialogError.textContent = res.reason || 'Could not choose that Champion';
    championDialogError.classList.remove('hidden');
    return;
  }
  championDialog.close();
  markDirty();
  renderActiveDeckEditor();
  setEditorNotice(`Chosen Champion set: ${card.name}`);
}

btnModeSaved?.addEventListener('click', () => {
  if (activeDeck && editorDirty) {
    if (!confirm('You have unsaved changes to this deck. Leave without saving?')) return;
  }
  showDecksListView();
});

btnModeBuild?.addEventListener('click', () => {
  if (!cardDB) return;
  if (
    activeDeck &&
    editorDirty &&
    !confirm('You have unsaved changes to this deck. Leave without saving?')
  )
    return;
  activeDeck = null;
  editorDirty = false;
  buildState = { query: '', filter: 'all' };
  showBuildView('new');
});

newDeckBtn?.addEventListener('click', () => {
  if (!cardDB) return;
  buildState = { query: '', filter: 'all' };
  showBuildView('new');
});

buildBackBtn?.addEventListener('click', () => {
  if (activeDeck) {
    buildView.classList.add('hidden');
    deckEditorView.classList.remove('hidden');
    syncModeSwitch(false);
    renderActiveDeckEditor();
  } else {
    showDecksListView();
  }
});

buildSearchInput?.addEventListener('input', () => {
  buildState.query = buildSearchInput.value;
  if (cardDB) renderBuildOptions(legendOptions, buildState, handlePickBuildOption);
});

buildFilters.forEach(pill => {
  pill.addEventListener('click', () => {
    buildState.filter = pill.dataset.filter || 'all';
    buildFilters.forEach(p => {
      const active = p === pill;
      p.classList.toggle('active', active);
      p.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (cardDB) renderBuildOptions(legendOptions, buildState, handlePickBuildOption);
  });
});

buildScanMoreBtn?.addEventListener('click', () => {
  pendingBuildReturn = true;
  showTab('scan');
});

btnAutoBuild?.addEventListener('click', () => showRecommendedBuilds());

btnAutoBack?.addEventListener('click', () => showLegendsBuildView('new'));

btnAutoScan?.addEventListener('click', () => {
  pendingBuildReturn = true;
  showTab('scan');
});

editorBackBtn?.addEventListener('click', () => tryLeaveEditor());

editorSaveBtn?.addEventListener('click', () => saveActiveDeck());

editorCopyBtn?.addEventListener('click', () => handleCopyDeck());

editorDeleteBtn?.addEventListener('click', () => deleteActiveDeck());

editorNameInput?.addEventListener('input', () => {
  if (!activeDeck) return;
  activeDeck.name = editorNameInput.value;
  markDirty();
});

editorTabBtns.forEach(btn => {
  btn.addEventListener('click', () => setEditorTab(btn.dataset.editorTab));
});

browserSearchInput?.addEventListener('input', () => {
  browserState.query = browserSearchInput.value;
  browserState.limit = 60;
  if (activeDeck && editorTab === 'add') renderActiveDeckEditor();
});

browserOwnedCheckbox?.addEventListener('change', () => {
  browserState.ownedOnly = browserOwnedCheckbox.checked;
  browserState.limit = 60;
  if (activeDeck && editorTab === 'add') renderActiveDeckEditor();
});

browserTypePills.forEach(pill => {
  pill.addEventListener('click', () => {
    browserState.type = pill.dataset.type;
    browserState.limit = 60;
    browserTypePills.forEach(p => {
      const active = p === pill;
      p.classList.toggle('active', active);
      p.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (activeDeck && editorTab === 'add') renderActiveDeckEditor();
  });
});

championCancelBtn?.addEventListener('click', () => championDialog.close());

championDialog?.addEventListener('close', () => {
  if (activeDeck && !activeDeck.chosenChampionId && !deckEditorView.classList.contains('hidden')) {
    setEditorNotice(
      'No Chosen Champion yet — this deck stays Incomplete until you choose one.',
      true
    );
  }
});

window.addEventListener('beforeunload', e => {
  if (activeDeck && editorDirty) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// --- Init & Lifecycle ---

async function migrateStoredDecks() {
  if (!cardDB) return;
  const nextDecks = [];
  let changed = false;
  for (const deck of decks) {
    const next = migrateDeck(deck, cardDB);
    const before = JSON.stringify({
      mainDeck: deck.mainDeck || {},
      runeDeck: deck.runeDeck || {},
      chosenChampionId: deck.chosenChampionId || null,
      championField: 'chosenChampionId' in deck
    });
    const after = JSON.stringify({
      mainDeck: next.mainDeck || {},
      runeDeck: next.runeDeck || {},
      chosenChampionId: next.chosenChampionId || null,
      championField: true
    });
    if (before !== after) {
      try {
        const saved = await saveDeck(next);
        nextDecks.push(saved);
        changed = true;
      } catch (e) {
        console.warn('Could not persist migrated deck:', e);
        nextDecks.push(next);
      }
    } else {
      nextDecks.push(deck);
    }
  }
  if (changed) {
    decks = nextDecks.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }
}

function downloadText(filename, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function handleDuplicateDeck(deckId) {
  const found = decks.find(d => d.id === deckId);
  if (!found || !cardDB) return;
  const copy = structuredClone ? structuredClone(found) : JSON.parse(JSON.stringify(found));
  copy.id = createEmptyDeck(copy.name || 'Untitled Deck').id;
  copy.name = `${copy.name || 'Untitled Deck'} (copy)`;
  copy.updatedAt = Date.now();
  const saved = await saveDeck(copy);
  decks.unshift(saved);
  decks.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  refreshDecksListView();
}

function handleExportDeck(deckId) {
  const found = decks.find(d => d.id === deckId);
  if (!found || !cardDB) return;
  downloadText(
    `${found.name || 'deck'}.json`,
    JSON.stringify(exportDeckJSON(found, cardDB), null, 2),
    'application/json'
  );
}

function refreshDecksListView() {
  if (!cardDB) return;
  renderDecksList(decks, collection, cardDB, openDeckEditor, {
    onDuplicate: handleDuplicateDeck,
    onExport: handleExportDeck
  });
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          swUpdateBanner?.classList.remove('hidden');
        }
      });
    });
    swUpdateBtn?.addEventListener('click', () => {
      if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      else location.reload();
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!swReloading) {
        swReloading = true;
        location.reload();
      }
    });
  } catch (e) {
    console.warn('Service worker registration failed:', e);
  }
}

async function init() {
  setStatus('Loading card database…');
  await openCollectionDB();
  [cardDB, hashDB, collection, decks] = await Promise.all([
    loadCardDB(),
    loadCardHashes(),
    getCollection(),
    getDecks()
  ]);
  await migrateStoredDecks();
  setRefs(cardDB, collection);
  buildFactChips();
  setStatus(`Ready (${cardDB.cards.length} cards, ${collection.length} owned)`);
  await startCamera();

  const shared = readDeckFromHash(location.hash, cardDB);
  if (shared.ok && shared.deck) {
    const saved = await saveDeck(shared.deck);
    decks.unshift(saved);
    decks.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    openDeckEditor(saved.id);
    history.replaceState(null, '', location.pathname + location.search);
  }
}

// --- Collection toolbar ---
collectionSearchInput?.addEventListener('input', () => renderCollection(collection, cardDB));
collectionDomainSelect?.addEventListener('change', () => renderCollection(collection, cardDB));
collectionTypeSelect?.addEventListener('change', () => renderCollection(collection, cardDB));
collectionSortSelect?.addEventListener('change', () => renderCollection(collection, cardDB));

collectionExportJsonBtn?.addEventListener('click', () => {
  downloadText(
    'eep-collection.json',
    JSON.stringify(serializeCollection(collection), null, 2),
    'application/json'
  );
});
collectionExportCsvBtn?.addEventListener('click', () => {
  downloadText('eep-collection.csv', serializeCollectionCSV(collection), 'text/csv');
});

collectionImportBtn?.addEventListener('click', () => collectionImportFileInput?.click());
collectionImportFileInput?.addEventListener('change', async () => {
  const file = collectionImportFileInput.files?.[0];
  if (!file || !cardDB) return;
  const text = await file.text();
  const parsed = parseCollectionExport(text, cardDB);
  if (!parsed.ok) {
    alert(parsed.errors.join('\n'));
    collectionImportFileInput.value = '';
    return;
  }
  const mode = collectionImportModeSelect?.value || 'merge';
  if (mode === 'replace') {
    if (
      collection.length &&
      !confirm('Replace your entire collection? Export a backup first. This cannot be undone.')
    ) {
      collectionImportFileInput.value = '';
      return;
    }
    await writeCollectionEntries(parsed.collection, { replace: true });
  } else {
    await writeCollectionEntries(parsed.collection, { replace: false });
  }
  const latest = await getCollection();
  collection.length = 0;
  collection.push(...latest);
  setRefs(cardDB, collection);
  renderCollection(collection, cardDB);
  if (parsed.warnings.length) alert(`Imported with warnings:\n${parsed.warnings.join('\n')}`);
  collectionImportFileInput.value = '';
});

// --- Deck toolbar ---
deckSearchInput?.addEventListener('input', refreshDecksListView);
deckSortSelect?.addEventListener('change', refreshDecksListView);

deckExportAllBtn?.addEventListener('click', () => {
  downloadText(
    'eep-decks.json',
    JSON.stringify(exportDecksJSON(decks, cardDB), null, 2),
    'application/json'
  );
});

deckImportBtn?.addEventListener('click', () => {
  deckImportText.value = '';
  deckImportError.classList.add('hidden');
  deckImportDialog.showModal();
});
deckImportCancelBtn?.addEventListener('click', () => deckImportDialog.close());
deckImportConfirmBtn?.addEventListener('click', async () => {
  if (!cardDB) return;
  let input = deckImportText.value.trim();
  const file = deckImportFileInput.files?.[0];
  if (!input && file) input = await file.text();
  const parsed = parseDeckExport(input, cardDB);
  if (!parsed.ok) {
    deckImportError.textContent = parsed.errors.join(' ');
    deckImportError.classList.remove('hidden');
    return;
  }
  if (parsed.unresolved?.length) {
    deckImportError.textContent = `Unknown cards: ${parsed.unresolved.map(u => u.ref?.id || u.ref?.code || '').join(', ')}`;
    deckImportError.classList.remove('hidden');
    return;
  }
  const saved = await saveDeck(parsed.deck);
  decks.unshift(saved);
  decks.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  deckImportDialog.close();
  deckImportFileInput.value = '';
  refreshDecksListView();
  setEditorNotice('Deck imported');
});
deckImportFileInput?.addEventListener('change', async () => {
  const file = deckImportFileInput.files?.[0];
  if (file) deckImportText.value = await file.text();
});

// --- Editor export/share ---
editorExportBtn?.addEventListener('click', () => {
  if (!activeDeck || !cardDB) return;
  downloadText(
    `${activeDeck.name || 'deck'}.json`,
    JSON.stringify(exportDeckJSON(activeDeck, cardDB), null, 2),
    'application/json'
  );
});
editorShareBtn?.addEventListener('click', () => {
  if (!activeDeck || !cardDB) return;
  const url = buildDeckShareURL(activeDeck, cardDB);
  if (url.length > 1800) {
    copyToClipboard(
      JSON.stringify(exportDeckJSON(activeDeck, cardDB)),
      'Deck JSON copied (link too long)',
      editorShareBtn
    );
  } else {
    copyToClipboard(url, 'Share link copied', editorShareBtn);
  }
});

// --- Service worker update banner ---
swUpdateBtn?.addEventListener('click', () => location.reload());

init();

// Register service worker after init is wired.
registerServiceWorker();

async function resumeScannerIfNeeded() {
  if (document.hidden || currentTab !== 'scan' || manualDialog.open) return;
  if (!isStreamAlive()) {
    setStatus('Restarting camera…');
    await startCamera();
  } else {
    if (video.paused) await video.play().catch(() => {});
    if (scanState === 'live' && !scanBusy) refreshScanStatus();
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    setTorch(false, false);
  } else {
    resumeScannerIfNeeded();
  }
});

window.addEventListener('pageshow', () => {
  resumeScannerIfNeeded();
});

window.addEventListener('pagehide', stopCamera);
