import { openCollectionDB, addCardToCollection, getCollection } from './db.js';
import { loadCardDB, findCardByOcr, findCardFromOcrText, parseOcr } from './cards.js';
import { rankDecksForCollection } from './decks.js';
import { renderCollection, renderDecks, showScanResult, setStatus } from './ui.js';

let cardDB = null;
let collection = []; // array of { ...card, count }
let scannerActive = false;
let videoStream = null;
let videoTrack = null;
let tesseractPromise = null;
let autoScanLoopActive = false;
let autoScanTimer = null;
let scanBusy = false;
let currentTab = 'scan';
let lastMatchedId = null;
let lastMatchedAt = 0;
const DUPLICATE_COOLDOWN_MS = 3500;
const AUTO_SCAN_INTERVAL_MS = 450;

const video = document.getElementById('scanner-video');
const canvas = document.getElementById('scanner-canvas');
const viewfinder = document.getElementById('viewfinder');
const idTarget = document.getElementById('id-target');
const scanReadEl = document.getElementById('scan-read');
const manualBtn = document.getElementById('btn-manual');
const manualDialog = document.getElementById('manual-dialog');
const manualInput = document.getElementById('manual-input');
const manualCancel = document.getElementById('btn-manual-cancel');
const manualAdd = document.getElementById('btn-manual-add');
const manualError = document.getElementById('manual-error');

function setScanRead(text) {
  if (!scanReadEl) return;
  const cleaned = (text || '').replace(/\s+/g, ' ').trim();
  scanReadEl.textContent = cleaned ? `Read: "${cleaned.slice(0, 48)}"` : '';
}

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
    renderCollection(collection, cardDB);
  } else if (tabId === 'decks') {
    pauseAutoScanLoop();
    renderDecks(rankDecksForCollection(collection, cardDB));
  } else if (tabId === 'scan') {
    startAutoScanLoop();
  }
}

navButtons.forEach(b => {
  b.addEventListener('click', () => showTab(b.dataset.tab));
});

// --- Camera / OCR ---

async function configureCameraTrack(track) {
  if (!track || !track.getCapabilities || !track.applyConstraints) return;
  try {
    const caps = track.getCapabilities();
    const advanced = {};

    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      advanced.focusMode = 'continuous';
    }

    if (Object.keys(advanced).length) {
      await track.applyConstraints({ advanced: [advanced] });
    }
  } catch (e) {
    console.warn('Could not apply camera focus constraints:', e);
  }
}

async function triggerRefocus(e) {
  if (!videoTrack || !videoTrack.getCapabilities || !videoTrack.applyConstraints) return;
  try {
    const caps = videoTrack.getCapabilities();
    const advanced = {};
    if (Array.isArray(caps.focusMode)) {
      if (caps.focusMode.includes('single-shot')) {
        advanced.focusMode = 'single-shot';
      } else if (caps.focusMode.includes('continuous')) {
        advanced.focusMode = 'continuous';
      }
    }
    if (e && viewfinder) {
      const rect = viewfinder.getBoundingClientRect();
      if (rect.width && rect.height) {
        const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        if (caps.pointsOfInterest) {
          advanced.pointsOfInterest = [{ x, y }];
        }
      }
    }
    if (Object.keys(advanced).length) {
      await videoTrack.applyConstraints({ advanced: [advanced] });
      setStatus('Focusing…');
      // Return to continuous focus shortly after single-shot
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

async function startCamera() {
  if (scannerActive) return true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus('Camera unavailable — use manual entry', true);
    return false;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
      audio: false,
    });
    videoStream = stream;
    videoTrack = stream.getVideoTracks()[0] || null;
    video.srcObject = stream;
    scannerActive = true;
    if (video.readyState < 1) {
      await new Promise(resolve => {
        video.onloadedmetadata = resolve;
      });
    }
    await video.play().catch(() => {});
    await configureCameraTrack(videoTrack);
    setStatus('Auto-scanning — align card ID in the box');
    return true;
  } catch (e) {
    console.error(e);
    setStatus('Camera unavailable — use manual entry', true);
    return false;
  }
}

function stopCamera() {
  pauseAutoScanLoop();
  if (!scannerActive) return;
  if (videoStream) {
    videoStream.getTracks().forEach(t => t.stop());
    videoStream = null;
  }
  videoTrack = null;
  video.srcObject = null;
  scannerActive = false;
}

// Crop strictly to the #id-target rectangle, accounting for video object-fit: cover
function captureTargetFrame() {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;

  const vfRect = viewfinder.getBoundingClientRect();
  const targetRect = idTarget.getBoundingClientRect();
  if (!vfRect.width || !vfRect.height || !targetRect.width || !targetRect.height) return null;

  const vw = video.videoWidth;
  const vh = video.videoHeight;

  // Compute object-fit: cover scale & offset
  const scale = Math.max(vfRect.width / vw, vfRect.height / vh);
  const renderedW = vw * scale;
  const renderedH = vh * scale;
  const offsetX = (renderedW - vfRect.width) / 2;
  const offsetY = (renderedH - vfRect.height) / 2;

  // Map target box CSS coordinates back to video pixel coordinates
  const sx = Math.max(0, (targetRect.left - vfRect.left + offsetX) / scale);
  const sy = Math.max(0, (targetRect.top - vfRect.top + offsetY) / scale);
  const sw = Math.min(vw - sx, targetRect.width / scale);
  const sh = Math.min(vh - sy, targetRect.height / scale);
  if (sw < 10 || sh < 10) return null;

  // Render at comfortable resolution with a clean padding border for Tesseract LSTM
  const pad = 16;
  const drawW = Math.min(960, Math.max(600, Math.round(sw * 1.5)));
  const drawH = Math.round(drawW * (sh / sw));
  const outW = drawW + pad * 2;
  const outH = drawH + pad * 2;
  canvas.width = outW;
  canvas.height = outH;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(video, sx, sy, sw, sh, pad, pad, drawW, drawH);

  // Grayscale + border-based polarity check + percentile contrast stretch
  const imgData = ctx.getImageData(pad, pad, drawW, drawH);
  const d = imgData.data;
  const hist = new Uint32Array(256);
  const pixelCount = drawW * drawH;
  const grayBuf = new Uint8Array(pixelCount);
  let edgeLumSum = 0;
  let edgeCount = 0;

  for (let y = 0; y < drawH; y++) {
    for (let x = 0; x < drawW; x++) {
      const p = y * drawW + x;
      const i = p * 4;
      const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      grayBuf[p] = g;
      hist[g]++;
      if (y < 6 || y >= drawH - 6 || x < 6 || x >= drawW - 6) {
        edgeLumSum += g;
        edgeCount++;
      }
    }
  }

  // Find 2nd and 98th percentile to normalize contrast under uneven lighting
  const lowCut = Math.floor(pixelCount * 0.02);
  const highCut = Math.floor(pixelCount * 0.98);
  let acc = 0, minG = 0, maxG = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= lowCut) { minG = v; break; }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= pixelCount - highCut) { maxG = v; break; }
  }
  const range = Math.max(24, maxG - minG);
  const invert = (edgeLumSum / Math.max(1, edgeCount)) < 130;

  for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
    let norm = ((grayBuf[p] - minG) * 255) / range;
    norm = Math.max(0, Math.min(255, norm));
    if (invert) norm = 255 - norm;
    d[i] = d[i + 1] = d[i + 2] = norm;
  }

  // Fill outer margin with white so Tesseract always sees dark text on white background
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.putImageData(imgData, pad, pad);

  return canvas.toDataURL('image/png');
}

async function ensureTesseract() {
  if (!tesseractPromise) {
    tesseractPromise = (async () => {
      const { createWorker, PSM } = await import('tesseract.js');
      const worker = await createWorker('eng');
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
        tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/-.:,'* ",
      });
      return worker;
    })().catch(err => {
      tesseractPromise = null;
      throw err;
    });
  }
  return tesseractPromise;
}

async function runOcr(imageUrl) {
  const worker = await ensureTesseract();
  const { data } = await worker.recognize(imageUrl);
  return data.text || '';
}

function updateScanningUI() {
  idTarget.classList.toggle('scanning', autoScanLoopActive && currentTab === 'scan' && !manualDialog.open);
}

function scheduleNextAutoScan() {
  if (autoScanTimer) clearTimeout(autoScanTimer);
  if (!autoScanLoopActive || currentTab !== 'scan' || manualDialog.open || document.hidden) {
    updateScanningUI();
    return;
  }
  autoScanTimer = setTimeout(autoScanTick, AUTO_SCAN_INTERVAL_MS);
}

async function autoScanTick() {
  if (!autoScanLoopActive || currentTab !== 'scan' || manualDialog.open || document.hidden) {
    updateScanningUI();
    return;
  }
  if (scanBusy || !cardDB) {
    scheduleNextAutoScan();
    return;
  }

  scanBusy = true;
  try {
    if (!scannerActive) {
      const ok = await startCamera();
      if (!ok) {
        autoScanLoopActive = false;
        updateScanningUI();
        return;
      }
    }

    const img = captureTargetFrame();
    if (!img) {
      scheduleNextAutoScan();
      return;
    }

    const text = await runOcr(img);
    setScanRead(text);
    const { card, parsed } = findCardFromOcrText(cardDB, text);

    if (card) {
      const now = Date.now();
      if (card.id === lastMatchedId && now - lastMatchedAt < DUPLICATE_COOLDOWN_MS) {
        setStatus(`Already scanned ${card.name} — next card`);
      } else {
        lastMatchedId = card.id;
        lastMatchedAt = now;
        await addCardToCollection(collection, card);
        showScanResult(card, `Added: ${card.name}`);
        setStatus(`Added ${card.name} — hold next card`);
        idTarget.classList.add('matched');
        setTimeout(() => idTarget.classList.remove('matched'), 900);
        renderCollection(collection, cardDB);
      }
    } else if (parsed) {
      setStatus(`Seen "${parsed.set.toUpperCase()} ${parsed.number}" — hold steady`);
    } else {
      setStatus('Auto-scanning — align card ID in the box');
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

manualBtn.addEventListener('click', () => {
  pauseAutoScanLoop();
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

// --- Init ---

async function init() {
  setStatus('Loading card database…');
  await openCollectionDB();
  cardDB = await loadCardDB();
  collection = await getCollection();
  setStatus(`Ready (${cardDB.cards.length} cards, ${collection.length} owned)`);
  // Pre-load OCR worker in the background so the first scan is fast
  ensureTesseract().catch(err => console.error('OCR preload failed:', err));
  const ok = await startCamera();
  if (ok && currentTab === 'scan') {
    startAutoScanLoop();
  }
}

init();

document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseAutoScanLoop();
  else if (currentTab === 'scan') startAutoScanLoop();
});

// Expose stop on page hide
window.addEventListener('pagehide', stopCamera);
