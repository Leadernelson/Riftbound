import {
  openCollectionDB,
  addCardToCollection,
  getCollection,
  getDecks,
  saveDeck,
  deleteDeck
} from './db.js';
import { loadCardDB, findCardByOcr, parseOcr } from './cards.js';
import {
  loadCardHashes,
  computeFrameDescriptor,
  matchCardFrame,
  classifyDomain,
  computeStatProbe,
  rerankWithStats
} from './matcher.js';
import {
  exportDeckText,
  exportMissingText,
  applyRuneSplit,
  addCardToDeck,
  removeCardFromDeck,
  setChosenChampion,
  validateDeck,
  migrateDeck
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
let autoScanLoopActive = false;
let autoScanTimer = null;
let scanBusy = false;
let currentTab = 'scan';

// Scan state — nothing is added without an explicit proposition tap
const DOMAINS = ['All', 'Calm', 'Fury', 'Body', 'Chaos', 'Mind', 'Order', 'Colorless'];
const DOMAIN_STORAGE_KEY = 'riftbound-domain';
const storedDomain = (() => {
  try {
    return localStorage.getItem(DOMAIN_STORAGE_KEY);
  } catch (_) {
    return null;
  }
})();
let userDomain = DOMAINS.includes(storedDomain) && storedDomain !== 'All' ? storedDomain : 'All';

let acceptingCard = false;
let lastStatusMsg = '';

function setStatusGuarded(msg, error = false) {
  if (msg === lastStatusMsg && !error) return;
  lastStatusMsg = msg;
  setStatus(msg, error);
}

let lastPropositionKey = '';
let currentBestCard = null;
let currentBestConfidence = 0;
let currentBestMargin = 1;

// Sticky proposition state: the displayed list only changes when a challenger
// clearly wins and persists; after a tap/dismiss it stays hidden until a
// different card (outside the current list) is stable.
let displayItems = [];
let pendingPrimaryId = null;
let pendingTicks = 0;
let blockedCardIds = new Set();
let blockedStatusMsg = 'Hold still — scan the next card';
let hintVisible = false;
let lowConfidenceSince = 0;
let requireDwellAfterBlock = false;

const SCAN_INTERVAL_MS = 500;

// Propositions appear as soon as the best match clears this floor
const PROPOSITION_CONFIDENCE = 0.5;
const STABLE_TICKS = 3; // ~1.5s at the 500ms scan rate
const CHALLENGE_MARGIN = 0.05; // challenger must beat the primary by this
const CHURN_MS = 3000; // clear a frozen list that keeps flipping

// Domain pre-filter: if domain classification margin is below this, search all cards
const DOMAIN_MARGIN_THRESHOLD = 0.15;

const FRAME_W = 68;
const FRAME_H = 96;

const video = document.getElementById('scanner-video');
const canvas = document.getElementById('scanner-canvas');
const viewfinder = document.getElementById('viewfinder');
const cardFrame = document.getElementById('card-frame');
const propositionsEl = document.getElementById('propositions');
const propositionsRow = document.getElementById('propositions-row');
const propositionsHintEl = document.getElementById('propositions-hint');
const propsNoneBtn = document.getElementById('btn-props-none');
const domainPillsEl = document.getElementById('domain-pills');
const torchBtn = document.getElementById('btn-torch');
const manualBtn = document.getElementById('btn-manual');
const manualDialog = document.getElementById('manual-dialog');
const manualInput = document.getElementById('manual-input');
const manualCancel = document.getElementById('btn-manual-cancel');
const manualAdd = document.getElementById('btn-manual-add');
const manualError = document.getElementById('manual-error');
const rescanBtn = document.getElementById('btn-rescan');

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
    pauseAutoScanLoop();
    resetStickyState();
    setTorch(false, false);
    renderCollection(collection, cardDB);
  } else if (tabId === 'decks') {
    pauseAutoScanLoop();
    resetStickyState();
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
    startAutoScanLoop();
  }
}

navButtons.forEach(b => {
  b.addEventListener('click', () => {
    if (b.dataset.tab !== 'decks') pendingBuildReturn = false;
    showTab(b.dataset.tab);
  });
});

// --- Continuous propositions (explicit tap to add; no auto-add) ---

function updateHint(show) {
  if (!propositionsHintEl) return;
  if (show === hintVisible) return;
  hintVisible = show;
  propositionsHintEl.classList.toggle('hidden', !show);
}

function cardStatText(card) {
  const parts = [];
  if (card.might != null) parts.push(`M${card.might}`);
  if (card.power != null) parts.push(`P${card.power}`);
  return parts.join(' · ');
}

function clearOverlay() {
  if (propositionsEl) propositionsEl.classList.add('hidden');
  if (propositionsRow) propositionsRow.innerHTML = '';
  lastPropositionKey = '';
  displayItems = [];
  pendingPrimaryId = null;
  pendingTicks = 0;
  updateHint(false);
}

function hidePropositions() {
  if (!propositionsEl) return;
  if (propositionsEl.classList.contains('hidden')) {
    updateHint(false);
    return;
  }
  lastPropositionKey = '';
  propositionsEl.classList.add('hidden');
  if (propositionsRow) propositionsRow.innerHTML = '';
  updateHint(false);
}

function resetStickyState() {
  clearOverlay();
  blockedCardIds.clear();
  lowConfidenceSince = 0;
  requireDwellAfterBlock = false;
}

function startBlockedState(ids) {
  for (const id of ids) if (id) blockedCardIds.add(id);
  clearOverlay();
  lowConfidenceSince = 0;
  requireDwellAfterBlock = false;
}

// Render the stable list. items[0] is the primary (emphasized, "Tap to add").
// The list is only re-rendered when its membership/order changes.
function renderPropositions(items, margin) {
  if (!propositionsEl || !propositionsRow || !items?.length) return;
  const key = items.map(c => c.card.id).join('|');
  const visible = !propositionsEl.classList.contains('hidden');
  if (key === lastPropositionKey && visible) {
    displayItems = items;
    return;
  }
  lastPropositionKey = key;
  displayItems = items;
  propositionsRow.innerHTML = '';
  items.forEach((item, index) => {
    const c = item.card;
    const isPrimary = index === 0;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'candidate-btn proposition-btn' + (isPrimary ? ' proposition-primary' : '');
    btn.title = `${Math.round(item.confidence * 100)}% match`;
    const stats = cardStatText(c);
    btn.innerHTML = `
      <img src="${escapeHtml(c.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(c.name)}" />
      <span class="candidate-name">${escapeHtml(c.name)}</span>
      <span class="candidate-meta">${escapeHtml(c.set.toUpperCase())} · ${escapeHtml(c.number)}</span>
      ${stats ? `<span class="candidate-stats">${escapeHtml(stats)}</span>` : ''}
      ${isPrimary ? '<span class="proposition-add">Tap to add</span>' : ''}
    `;
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (acceptingCard) return;
      acceptingCard = true;
      const listIds = displayItems.map(i => i.card.id);
      logScanEvent('proposition-tap', c, item.confidence, margin);
      acceptCard(c)
        .then(() => {
          // Hide and require a different card (outside this list) to become
          // stable — only after the add actually succeeded.
          blockedStatusMsg = `Added ${c.name} — scan the next card`;
          startBlockedState(listIds);
          setStatusGuarded(blockedStatusMsg);
        })
        .catch(err => {
          console.error('Could not add card:', err);
          setStatus('Could not add that card', true);
        })
        .finally(() => {
          acceptingCard = false;
        });
    });
    propositionsRow.appendChild(btn);
  });
  propositionsEl.classList.remove('hidden');
  updateHint(false);
}

async function acceptCard(card) {
  await addCardToCollection(collection, card);
  showScanResult(card, `Added: ${card.name}`);
  setStatus(`Added ${card.name} — next card`);
  cardFrame.classList.add('matched');
  setTimeout(() => cardFrame.classList.remove('matched'), 850);
  renderCollection(collection, cardDB);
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
      if (advanced.focusMode === 'single-shot' && caps.focusMode.includes('continuous')) {
        setTimeout(() => {
          videoTrack?.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
        }, 1200);
      }
    }
  } catch (err) {
    console.warn('Refocus failed:', err);
  }
}

viewfinder.addEventListener('click', triggerRefocus);

function isStreamAlive() {
  return Boolean(
    scannerActive &&
    videoStream &&
    videoStream.active &&
    videoTrack &&
    videoTrack.readyState === 'live'
  );
}

const TELEMETRY_KEY = 'riftbound-scan-telemetry';

function logScanEvent(outcome, card, confidence, margin) {
  try {
    const raw = localStorage.getItem(TELEMETRY_KEY);
    const events = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(events)) return;
    events.push({
      t: Date.now(),
      outcome, // 'domain-switch' | 'proposition-tap' | 'proposition-dismiss'
      card: card ? card.name : null,
      confidence: confidence != null ? Math.round(confidence * 100) : null,
      margin: margin != null ? Math.round(margin * 1000) / 1000 : null
    });
    if (events.length > 200) events.splice(0, events.length - 200);
    localStorage.setItem(TELEMETRY_KEY, JSON.stringify(events));
  } catch (_) {}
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
    setStatus('Camera unavailable — use manual entry', true);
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
          startCamera().then(ok => {
            if (ok) startAutoScanLoop();
          });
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
    setStatus('Hold a card inside the frame');
    return true;
  } catch (e) {
    console.error(e);
    setStatus('Camera unavailable — use manual entry', true);
    return false;
  }
}

function stopCamera() {
  pauseAutoScanLoop();
  cleanupCameraStream();
}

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

// Crop strictly to .card-frame (with matching inset), accounting for object-fit: cover.
// cropScale: distance tolerance (0.9/1.0/1.1 around the card-frame region).
// offX/offY: off-center framing tolerance as a fraction of crop size (-0.1..0.1).
function captureCardFrameRgba(cropScale = 1, offX = 0, offY = 0) {
  const geom = getCardCropGeometry();
  if (!geom) return null;
  const rect = getTransformedCrop(geom, cropScale, offX, offY);
  if (!rect) return null;

  canvas.width = FRAME_W;
  canvas.height = FRAME_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, rect.cx, rect.cy, rect.cw, rect.ch, 0, 0, FRAME_W, FRAME_H);
  return ctx.getImageData(0, 0, FRAME_W, FRAME_H).data;
}

// Draw one inset-normalized box from the same crop transform that produced the
// winning match, into a small RGBA patch for Might/Power verification.
function captureNormalizedBox(geom, transform, box, outW, outH) {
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
  ctx.drawImage(video, x, y, sw, sh, 0, 0, outW, outH);
  return { rgba: ctx.getImageData(0, 0, outW, outH).data, width: outW, height: outH };
}

function captureStatProbe(transform) {
  const stat = hashDB?.stat;
  if (!stat || !transform) return null;
  const geom = getCardCropGeometry();
  if (!geom) return null;
  const pad = stat.pad ?? 4;
  const paddedBox = (box, patchW, patchH) => {
    const padU = ((box.u1 - box.u0) * pad) / patchW;
    const padV = ((box.v1 - box.v0) * pad) / patchH;
    return { u0: box.u0 - padU, v0: box.v0 - padV, u1: box.u1 + padU, v1: box.v1 + padV };
  };
  const might = captureNormalizedBox(
    geom,
    transform,
    paddedBox(stat.boxes.might, stat.mw, stat.mh),
    stat.mw + pad * 2,
    stat.mh + pad * 2
  );
  const power = captureNormalizedBox(
    geom,
    transform,
    paddedBox(stat.boxes.power, stat.pw, stat.ph),
    stat.pw + pad * 2,
    stat.ph + pad * 2
  );
  if (!might || !power) return null;
  return computeStatProbe(stat, { might, power });
}

// --- Auto-scan loop ---

function updateScanningUI() {
  cardFrame.classList.toggle(
    'scanning',
    autoScanLoopActive && currentTab === 'scan' && !manualDialog.open
  );
}

function scheduleNextAutoScan() {
  if (autoScanTimer) clearTimeout(autoScanTimer);
  if (!autoScanLoopActive || currentTab !== 'scan' || manualDialog.open || document.hidden) {
    updateScanningUI();
    return;
  }
  autoScanTimer = setTimeout(autoScanTick, SCAN_INTERVAL_MS);
}

async function autoScanTick() {
  if (!autoScanLoopActive || currentTab !== 'scan' || manualDialog.open || document.hidden) {
    updateScanningUI();
    return;
  }
  if (scanBusy || !cardDB || !hashDB) {
    scheduleNextAutoScan();
    return;
  }

  scanBusy = true;
  try {
    if (!isStreamAlive()) {
      const ok = await startCamera();
      if (!ok) {
        autoScanLoopActive = false;
        updateScanningUI();
        return;
      }
    }

    // Domain source: an explicit chip choice is strict (the user owns that
    // decision). With "All" we fall back to automatic classification as a soft
    // prior so a wrong guess can never lock the correct card out of the search.
    let scanDomain = null;
    let strictDomain = false;
    if (userDomain !== 'All') {
      scanDomain = userDomain;
      strictDomain = userDomain !== 'Colorless';
    } else {
      const classifyRgba = captureCardFrameRgba(1, 0, 0);
      if (classifyRgba) {
        const classifyDesc = computeFrameDescriptor(classifyRgba, FRAME_W, FRAME_H);
        const { domain, margin } = classifyDomain(classifyDesc.c, hashDB.domainSignatures);
        if (margin >= DOMAIN_MARGIN_THRESHOLD) scanDomain = domain;
      }
    }

    const scales = [0.9, 1.0, 1.1];
    // Full-step offsets (±0.1) plus half steps (±0.05) on axes and diagonals,
    // so off-center and diagonally shifted cards still land inside a crop.
    const offsets = [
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
    let bestMatch = null;
    let bestTransform = null;
    for (const scale of scales) {
      for (const [ox, oy] of offsets) {
        const rgba = captureCardFrameRgba(scale, ox, oy);
        if (!rgba) continue;
        const descriptor = computeFrameDescriptor(rgba, FRAME_W, FRAME_H);
        const match = matchCardFrame(hashDB, descriptor, cardDB, scanDomain, strictDomain);
        if (match && (!bestMatch || match.best.confidence > bestMatch.best.confidence)) {
          bestMatch = match;
          bestTransform = { scale, offX: ox, offY: oy };
          // Confident enough — no need to keep searching crops/scales.
          if (bestMatch.best.confidence >= 0.95) break;
        }
      }
      if (bestMatch && bestMatch.best.confidence >= 0.95) break;
    }

    // Verify the printed Might/Power corners of the winning crop against the
    // top candidates. Only relative stat differences re-rank; a blurry or
    // occluded corner cannot invent confidence on its own.
    if (bestMatch && bestTransform && hashDB.stat) {
      const probe = captureStatProbe(bestTransform);
      if (probe) bestMatch = rerankWithStats(bestMatch, probe);
    }
    const now = Date.now();

    if (!bestMatch) {
      if (displayItems.length) {
        if (!lowConfidenceSince) lowConfidenceSince = now;
        if (now - lowConfidenceSince > CHURN_MS) {
          resetStickyState();
          setStatusGuarded('Hold a card inside the frame');
        } else {
          updateHint(true);
          setStatusGuarded('Hold steady — scanning');
        }
      } else {
        hidePropositions();
        setStatusGuarded('Hold a card inside the frame');
      }
      return;
    }

    const { best, second, topCandidates } = bestMatch;
    const margin = second ? best.confidence - second.confidence : 1;
    currentBestCard = best.card;
    currentBestConfidence = best.confidence;
    currentBestMargin = margin;

    // After a tap or "None of these" the row stays hidden until a *different*
    // card becomes the stable best. The whole previous list is blocked so the
    // same scan can't reappear and invite a duplicate add. The block lasts
    // while the blocked card is still the confident best.
    const blockedActive = blockedCardIds.size > 0;
    const bestBlocked = blockedCardIds.has(best.card.id);
    if (blockedActive && bestBlocked && best.confidence >= PROPOSITION_CONFIDENCE) {
      hidePropositions();
      updateHint(true);
      setStatusGuarded(blockedStatusMsg);
      return;
    }
    if (blockedActive && (!bestBlocked || best.confidence < PROPOSITION_CONFIDENCE)) {
      blockedCardIds.clear();
      requireDwellAfterBlock = true;
    }

    const candidates = topCandidates.filter(c => !blockedCardIds.has(c.card.id));
    const rawPrimaryId = candidates[0]?.card.id ?? null;
    const displayedPrimaryId = displayItems[0]?.card.id ?? null;
    const displayedPrimaryConfidence = displayItems[0]?.confidence ?? 0;
    const isChallenger = displayedPrimaryId !== null && rawPrimaryId !== displayedPrimaryId;

    if (best.confidence < PROPOSITION_CONFIDENCE) {
      if (displayItems.length) {
        if (!lowConfidenceSince) lowConfidenceSince = now;
        if (now - lowConfidenceSince > CHURN_MS) {
          resetStickyState();
          setStatusGuarded('Hold a card inside the frame');
        } else {
          updateHint(true);
          setStatusGuarded('Hold steady — scanning');
        }
      } else {
        hidePropositions();
        setStatusGuarded('Hold a card inside the frame');
      }
      return;
    }
    lowConfidenceSince = 0;

    if (!isChallenger) {
      pendingPrimaryId = null;
      pendingTicks = 0;
      if (displayItems.length === 0) {
        if (requireDwellAfterBlock) {
          pendingPrimaryId = rawPrimaryId;
          pendingTicks = 1;
          updateHint(true);
          setStatusGuarded('Hold steady — scanning');
          return;
        }
        renderPropositions(candidates.slice(0, 5), margin);
        requireDwellAfterBlock = false;
        setStatusGuarded(`${Math.round(best.confidence * 100)}% match — tap the right card`);
      } else {
        updateHint(false);
        setStatusGuarded(`${Math.round(best.confidence * 100)}% match — tap the right card`);
      }
      return;
    }

    // A challenger is outranking the displayed primary. It must clear the
    // confidence floor, beat the current primary by the margin, and hold that
    // lead for several scans before the list is allowed to move.
    const challengerMargin = best.confidence - displayedPrimaryConfidence;
    const challengerQualifies =
      best.confidence >= PROPOSITION_CONFIDENCE &&
      displayedPrimaryConfidence >= PROPOSITION_CONFIDENCE &&
      challengerMargin >= CHALLENGE_MARGIN;

    if (challengerQualifies && pendingPrimaryId === rawPrimaryId) {
      pendingTicks += 1;
    } else {
      pendingPrimaryId = rawPrimaryId;
      pendingTicks = challengerQualifies ? 1 : 0;
    }

    if (pendingTicks >= STABLE_TICKS) {
      renderPropositions(candidates.slice(0, 5), margin);
      pendingPrimaryId = null;
      pendingTicks = 0;
      requireDwellAfterBlock = false;
      setStatusGuarded(`${Math.round(best.confidence * 100)}% match — tap the right card`);
    } else {
      updateHint(true);
      setStatusGuarded('Hold steady — scanning');
    }
  } catch (e) {
    console.error('Auto-scan error:', e);
    setStatus('Scanner error — retrying…', true);
  } finally {
    scanBusy = false;
    scheduleNextAutoScan();
  }
}

function startAutoScanLoop() {
  if (currentTab !== 'scan') return;
  autoScanLoopActive = true;
  updateScanningUI();
  scheduleNextAutoScan();
}

function pauseAutoScanLoop() {
  autoScanLoopActive = false;
  if (autoScanTimer) {
    clearTimeout(autoScanTimer);
    autoScanTimer = null;
  }
  updateScanningUI();
}

// --- Manual Entry ---

manualBtn.addEventListener('click', () => {
  pauseAutoScanLoop();
  resetStickyState();
  manualInput.value = '';
  manualError.classList.add('hidden');
  manualDialog.showModal();
});
manualCancel.addEventListener('click', () => manualDialog.close());

rescanBtn?.addEventListener('click', () => {
  pauseAutoScanLoop();
  startAutoScanLoop();
});
manualDialog.addEventListener('close', () => {
  if (currentTab === 'scan') startAutoScanLoop();
});

// --- Domain chips (explicit filter, persisted across sessions) ---

function applyDomainPills() {
  if (!domainPillsEl) return;
  domainPillsEl.querySelectorAll('.pill').forEach(pill => {
    const active = pill.dataset.domain === userDomain;
    pill.classList.toggle('active', active);
    pill.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function triggerImmediateScan() {
  if (autoScanTimer) {
    clearTimeout(autoScanTimer);
    autoScanTimer = null;
  }
  if (
    autoScanLoopActive &&
    currentTab === 'scan' &&
    !scanBusy &&
    !manualDialog.open &&
    !document.hidden
  ) {
    autoScanTick();
  } else {
    scheduleNextAutoScan();
  }
}

domainPillsEl?.querySelectorAll('.pill').forEach(pill => {
  pill.addEventListener('click', () => {
    const domain = pill.dataset.domain;
    if (!DOMAINS.includes(domain) || domain === userDomain) return;
    userDomain = domain;
    try {
      localStorage.setItem(DOMAIN_STORAGE_KEY, domain);
    } catch (_) {}
    applyDomainPills();
    logScanEvent('domain-switch', null, null, null);
    resetStickyState();
    triggerImmediateScan();
  });
});

propsNoneBtn?.addEventListener('click', e => {
  e.stopPropagation();
  logScanEvent('proposition-dismiss', currentBestCard, currentBestConfidence, currentBestMargin);
  const ids = displayItems.length
    ? displayItems.map(i => i.card.id)
    : [currentBestCard?.id].filter(Boolean);
  if (ids.length) {
    blockedStatusMsg = 'None of these — scan the next card';
    startBlockedState(ids);
  } else {
    resetStickyState();
  }
  setStatus('None of these — scan the next card');
});

applyDomainPills();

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
  if (cardDB) renderDecksList(decks, collection, cardDB, openDeckEditor);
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
  setStatus(`Ready (${cardDB.cards.length} cards, ${collection.length} owned)`);
  const ok = await startCamera();
  if (ok && currentTab === 'scan') {
    startAutoScanLoop();
  }
}

init();

async function resumeScannerIfNeeded() {
  if (document.hidden || currentTab !== 'scan' || manualDialog.open) return;
  if (!isStreamAlive()) {
    setStatus('Restarting camera…');
    await startCamera();
  } else if (video.paused) {
    await video.play().catch(() => {});
  }
  startAutoScanLoop();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pauseAutoScanLoop();
    setTorch(false, false);
  } else {
    resumeScannerIfNeeded();
  }
});

window.addEventListener('pageshow', () => {
  resumeScannerIfNeeded();
});

window.addEventListener('pagehide', stopCamera);
