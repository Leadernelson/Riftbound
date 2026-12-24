import { openCollectionDB, addCardToCollection, getCollection, removeCardFromCollection, clearCollection } from './db.js';
import { loadCardDB, findCardByOcr } from './cards.js';
import { rankDecksForCollection } from './decks.js';
import { renderCollection, renderDecks, showScanResult, setStatus } from './ui.js';

let cardDB = null;
let collection = []; // array of { card, count }
let scannerActive = false;
let videoStream = null;
let tesseractReady = false;
let tesseractPromise = null;

const video = document.getElementById('scanner-video');
const canvas = document.getElementById('scanner-canvas');
const scanBtn = document.getElementById('btn-scan');
const manualBtn = document.getElementById('btn-manual');
const manualDialog = document.getElementById('manual-dialog');
const manualInput = document.getElementById('manual-input');
const manualCancel = document.getElementById('btn-manual-cancel');
const manualAdd = document.getElementById('btn-manual-add');
const manualError = document.getElementById('manual-error');
const statusEl = document.getElementById('scan-status');

// Tab navigation
const navButtons = document.querySelectorAll('.nav');
const panels = document.querySelectorAll('.panel');

function showTab(tabId) {
  navButtons.forEach(b => {
    b.ariaPressed = b.dataset.tab === tabId ? 'true' : 'false';
  });
  panels.forEach(p => {
    p.classList.toggle('active', p.id === `panel-${tabId}`);
  });
  if (tabId === 'collection') renderCollection(collection, cardDB);
  if (tabId === 'decks') renderDecks(rankDecksForCollection(collection, cardDB));
}

navButtons.forEach(b => {
  b.addEventListener('click', () => showTab(b.dataset.tab));
});

// --- Camera / OCR ---

async function startCamera() {
  if (scannerActive) return Promise.resolve();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1280 } },
    });
    videoStream = stream;
    video.srcObject = stream;
    scannerActive = true;
    await new Promise(r => video.onloadedmetadata = r);
    setStatus('Camera ready — hold a card in frame');
  } catch (e) {
    console.error(e);
    setStatus('Camera unavailable — use manual entry', true);
  }
}

function stopCamera() {
  if (!scannerActive) return;
  if (videoStream) {
    videoStream.getTracks().forEach(t => t.stop());
    videoStream = null;
  }
  video.srcObject = null;
  scannerActive = false;
}

async function captureFrame() {
  if (video.readyState < 2) return null;
  const w = video.videoWidth || 640;
  const h = video.videoHeight || 480;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  // Crop bottom strip where collector number lives (bottom ~24%)
  const cropH = Math.round(h * 0.26);
  ctx.drawImage(video, 0, h - cropH, w, cropH, 0, 0, w, cropH);
  return canvas.toDataURL('image/jpeg', 0.85);
}

async function ensureTesseract() {
  if (tesseractReady) return;
  if (!tesseractPromise) {
    tesseractPromise = (async () => {
      const { Tesseract } = await import('tesseract.js');
      const worker = await Tesseract.createWorker('eng');
      await worker.setParameters({ tessedit_pageseg_mode: 6 }); // single block of text
      tesseractReady = true;
      return worker;
    })();
  }
  return tesseractPromise;
}

async function runOcr(imageUrl) {
  const worker = await ensureTesseract();
  setStatus('Reading card…');
  const { data } = await worker.recognize(imageUrl);
  return data.text;
}

function parseOcr(text) {
  // Matches: OGN · 030/298, OGN-030/298, unl t01, OGN 30, RAD 68, RAD SP4
  const m = text.match(/([A-Za-z]{2,4})\s*[·\-•:\s]\s*([A-Za-z0-9]+)\/?(\d*)/i);
  if (!m) return null;
  return {
    set: m[1].toLowerCase(),
    number: m[2],
    setTotal: m[3] || null,
    raw: m[0],
  };
}

async function handleScan() {
  if (!cardDB) {
    setStatus('Loading card database…', true);
    return;
  }
  await startCamera();
  if (!scannerActive) return;
  setStatus('Scanning…');
  try {
    const img = await captureFrame();
    if (!img) throw new Error('No frame — camera may still be starting. Try again.');
    const text = await runOcr(img);
    const parsed = parseOcr(text);
    setStatus('Ready');
    if (!parsed) {
      showScanResult(null, 'Couldn\'t read the collector number. Try again or enter manually.');
      return;
    }
    const card = findCardByOcr(cardDB, parsed);
    if (card) {
      addCardToCollection(collection, card);
      showScanResult(card, `Added: ${card.name}`);
      renderCollection(collection, cardDB);
    } else {
      showScanResult(null, `No card matched "${parsed.set.toUpperCase()} ${parsed.number}". Try manual entry.`);
    }
  } catch (e) {
    console.error(e);
    setStatus('Scan failed — try manual entry', true);
  }
}

scanBtn.addEventListener('click', handleScan);
manualBtn.addEventListener('click', () => {
  manualInput.value = '';
  manualError.classList.add('hidden');
  manualDialog.showModal();
});
manualCancel.addEventListener('click', () => manualDialog.close());
manualAdd.addEventListener('click', async () => {
  if (!cardDB) {
    manualError.textContent = 'Card database still loading — try again in a moment.';
    manualError.classList.remove('hidden');
    return;
  }
  const raw = manualInput.value.trim();
  if (!raw) return;
  const parsed = parseOcr(raw);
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
  addCardToCollection(collection, card);
  manualDialog.close();
  renderCollection(collection, cardDB);
  showTab('collection');
});

// --- Init ---

async function init() {
  setStatus('Loading card database…');
  cardDB = await loadCardDB();
  collection = await getCollection();
  setStatus(`Ready (${cardDB.length} cards, ${collection.length} owned)`);
  // Pre-load OCR worker in the background so the first scan is fast
  ensureTesseract().catch(() => {});
  startCamera();
  showTab('scan');
}

init();

// Expose stop on page hide
window.addEventListener('pagehide', stopCamera);
