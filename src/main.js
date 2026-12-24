import { openCollectionDB, addCardToCollection, getCollection } from './db.js';
import { loadCardDB, findCardByOcr, parseOcr } from './cards.js';
import { loadCardHashes, computeFrameDescriptor, matchCardFrame } from './matcher.js';
import { rankDecksForCollection } from './decks.js';
import { renderCollection, renderDecks, showScanResult, setStatus, escapeHtml } from './ui.js';

let cardDB = null;
let hashDB = null;
let collection = []; // array of { ...card, count }
let scannerActive = false;
let videoStream = null;
let videoTrack = null;
let torchSupported = false;
let torchEnabled = false;
let autoScanLoopActive = false;
let autoScanTimer = null;
let scanBusy = false;
let currentTab = 'scan';

// Stability & cooldown state
let candidateId = null;
let candidateStreak = 0;
let lastAddedId = null;
let lastAddedAt = 0;
let ambiguousVisible = false;

const SCAN_INTERVAL_MS = 220;
const DUPLICATE_COOLDOWN_MS = 3500;
const REQUIRED_STREAK = 2;

// Matching thresholds (tuned from blur/dark/bright/offset benchmark)
const AUTO_ADD_CONFIDENCE = 0.73;
const AUTO_ADD_MARGIN = 0.045;
const AMBIGUOUS_CONFIDENCE = 0.66;

const FRAME_W = 68;
const FRAME_H = 96;

const video = document.getElementById('scanner-video');
const canvas = document.getElementById('scanner-canvas');
const viewfinder = document.getElementById('viewfinder');
const cardFrame = document.getElementById('card-frame');
const candidatesEl = document.getElementById('scan-candidates');
const torchBtn = document.getElementById('btn-torch');
const manualBtn = document.getElementById('btn-manual');
const manualDialog = document.getElementById('manual-dialog');
const manualInput = document.getElementById('manual-input');
const manualCancel = document.getElementById('btn-manual-cancel');
const manualAdd = document.getElementById('btn-manual-add');
const manualError = document.getElementById('manual-error');

// Tab navigation
const navButtons = document.querySelectorAll('.nav');
const panels = document.querySelectorAll('.panel');

function showTab(tabId) {
  currentTab = tabId;
  navButtons.forEach(b => {
    b.ariaPressed = b.dataset.tab === tabId ? 'true' : 'false';
  });
  panels.forEach(p => {
    p.classList.toggle('active', p.id === `panel-${tabId}`);
  });
  if (tabId === 'collection') {
    pauseAutoScanLoop();
    hideCandidates();
    setTorch(false, false);
    renderCollection(collection, cardDB);
  } else if (tabId === 'decks') {
    pauseAutoScanLoop();
    hideCandidates();
    setTorch(false, false);
    renderDecks(rankDecksForCollection(collection, cardDB));
  } else if (tabId === 'scan') {
    if (torchEnabled && torchSupported) setTorch(true, false);
    startAutoScanLoop();
  }
}

navButtons.forEach(b => {
  b.addEventListener('click', () => showTab(b.dataset.tab));
});

// --- Candidate picker for close matches ---

function hideCandidates() {
  ambiguousVisible = false;
  if (candidatesEl) {
    candidatesEl.classList.add('hidden');
    candidatesEl.innerHTML = '';
  }
}

function showCandidates(candidates) {
  if (!candidatesEl || !candidates?.length) return;
  ambiguousVisible = true;
  candidatesEl.classList.remove('hidden');
  candidatesEl.innerHTML = `
    <div class="scan-candidates-title">Close match — tap the right card</div>
    <div class="scan-candidates-row"></div>
  `;
  const row = candidatesEl.querySelector('.scan-candidates-row');
  for (const item of candidates) {
    const c = item.card;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'candidate-btn';
    btn.innerHTML = `
      <img src="${escapeHtml(c.image || `${import.meta.env.BASE_URL}placeholder.svg`)}" alt="${escapeHtml(c.name)}" />
      <span class="candidate-name">${escapeHtml(c.name)}</span>
      <span class="candidate-meta">${escapeHtml(c.set.toUpperCase())} · ${escapeHtml(c.number)}</span>
    `;
    btn.addEventListener('click', async () => {
      await acceptCard(c);
      hideCandidates();
    });
    row.appendChild(btn);
  }
}

async function acceptCard(card) {
  lastAddedId = card.id;
  lastAddedAt = Date.now();
  candidateId = null;
  candidateStreak = 0;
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
  if (persistPreference) torchEnabled = Boolean(on);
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

function cleanupCameraStream() {
  if (videoStream) {
    videoStream.getTracks().forEach(t => {
      try { t.stop(); } catch (_) {}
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
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
    videoStream = stream;
    videoTrack = stream.getVideoTracks()[0] || null;
    if (videoTrack) {
      videoTrack.addEventListener('ended', () => {
        console.warn('Camera track ended — will restart on resume');
        cleanupCameraStream();
        if (!document.hidden && currentTab === 'scan') {
          startCamera().then(ok => { if (ok) startAutoScanLoop(); });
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

// Crop strictly to .card-frame (with matching inset), accounting for object-fit: cover
function captureCardFrameRgba() {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;

  const vfRect = viewfinder.getBoundingClientRect();
  const frameRect = cardFrame.getBoundingClientRect();
  if (!vfRect.width || !vfRect.height || !frameRect.width || !frameRect.height) return null;

  const vw = video.videoWidth;
  const vh = video.videoHeight;

  const scale = Math.max(vfRect.width / vw, vfRect.height / vh);
  const renderedW = vw * scale;
  const renderedH = vh * scale;
  const offsetX = (renderedW - vfRect.width) / 2;
  const offsetY = (renderedH - vfRect.height) / 2;

  const rawSx = (frameRect.left - vfRect.left + offsetX) / scale;
  const rawSy = (frameRect.top - vfRect.top + offsetY) / scale;
  const rawSw = frameRect.width / scale;
  const rawSh = frameRect.height / scale;

  const inset = hashDB?.inset ?? 0.04;
  const sx = Math.max(0, rawSx + rawSw * inset);
  const sy = Math.max(0, rawSy + rawSh * inset);
  const sw = Math.min(vw - sx, rawSw * (1 - inset * 2));
  const sh = Math.min(vh - sy, rawSh * (1 - inset * 2));
  if (sw < 16 || sh < 16) return null;

  canvas.width = FRAME_W;
  canvas.height = FRAME_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, FRAME_W, FRAME_H);
  return ctx.getImageData(0, 0, FRAME_W, FRAME_H).data;
}

// --- Auto-scan loop ---

function updateScanningUI() {
  cardFrame.classList.toggle('scanning', autoScanLoopActive && currentTab === 'scan' && !manualDialog.open);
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

    const rgba = captureCardFrameRgba();
    if (!rgba) {
      scheduleNextAutoScan();
      return;
    }

    const descriptor = computeFrameDescriptor(rgba, FRAME_W, FRAME_H);
    const match = matchCardFrame(hashDB, descriptor, cardDB);
    if (!match) {
      scheduleNextAutoScan();
      return;
    }

    const { best, second, topCandidates } = match;
    const margin = second ? best.confidence - second.confidence : 1;
    const now = Date.now();
    const pct = Math.round(best.confidence * 100);

    // Clear confident match
    if (best.confidence >= AUTO_ADD_CONFIDENCE && margin >= AUTO_ADD_MARGIN) {
      if (best.card.id === lastAddedId && now - lastAddedAt < DUPLICATE_COOLDOWN_MS) {
        setStatus(`Already scanned ${best.card.name} — next card`);
        candidateId = null;
        candidateStreak = 0;
        hideCandidates();
      } else {
        if (candidateId === best.card.id) {
          candidateStreak++;
        } else {
          candidateId = best.card.id;
          candidateStreak = 1;
        }
        if (candidateStreak >= REQUIRED_STREAK) {
          hideCandidates();
          await acceptCard(best.card);
        } else {
          setStatus(`Matching ${best.card.name} (${pct}%)…`);
        }
      }
    } else if (best.confidence >= AMBIGUOUS_CONFIDENCE) {
      // Close call between top candidates — let the user tap the right printing
      if (!(best.card.id === lastAddedId && now - lastAddedAt < DUPLICATE_COOLDOWN_MS)) {
        candidateStreak = 0;
        if (!ambiguousVisible) {
          showCandidates(topCandidates);
        }
        setStatus(`Close match (${pct}%) — tap below or hold steady`);
      }
    } else {
      candidateId = null;
      candidateStreak = 0;
      if (ambiguousVisible) hideCandidates();
      setStatus('Hold a card inside the frame');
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
  hideCandidates();
  manualInput.value = '';
  manualError.classList.add('hidden');
  manualDialog.showModal();
});
manualCancel.addEventListener('click', () => manualDialog.close());
manualDialog.addEventListener('close', () => {
  if (currentTab === 'scan') startAutoScanLoop();
});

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

// --- Init & Lifecycle ---

async function init() {
  setStatus('Loading card database…');
  await openCollectionDB();
  [cardDB, hashDB, collection] = await Promise.all([
    loadCardDB(),
    loadCardHashes(),
    getCollection(),
  ]);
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
