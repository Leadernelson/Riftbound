import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
import {
  rankCardsWithinFacts,
  decodeBase64,
  bytesToUint32Array,
  normalizeColor,
  normalizeGray
} from '../src/matcher.js';

// Offline diagnostic: perturb each card's stored descriptor (lighting / blur
// simulation) and check whether visual ranking still recovers the correct card
// inside an unrestricted bucket. Reports top-1 / top-3 / top-5 accuracy and the
// average best-vs-second gap.

const ROOT = path.join(__dirname, '..');

function loadJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

function buildHashDB() {
  const raw = loadJson('public/data/card-hashes.json');
  const entries = raw.cards.map(c => ({
    id: c.id,
    h: bytesToUint32Array(decodeBase64(c.h)),
    c: normalizeColor(decodeBase64(c.c)),
    g: normalizeGray(decodeBase64(c.g))
  }));
  return { version: raw.version, inset: raw.inset ?? 0.04, entries };
}

function normalizeGrayVec(v) {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i];
  const mean = sum / v.length;
  const out = new Float32Array(v.length);
  let normSq = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i] - mean;
    out[i] = x;
    normSq += x * x;
  }
  const inv = normSq > 1e-6 ? 1 / Math.sqrt(normSq) : 0;
  for (let i = 0; i < v.length; i++) out[i] *= inv;
  return out;
}

function normalizeColorVec(v) {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i];
  const mean = sum / v.length || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / mean;
  return out;
}

function perturb(entry) {
  // Simulate lighting change (color) and slight blur / sensor noise (grayscale).
  const qC = new Float32Array(entry.c);
  const qG = new Float32Array(entry.g);
  for (let i = 0; i < qC.length; i++) qC[i] *= 0.85 + Math.random() * 0.3;
  for (let i = 0; i < qG.length; i++) qG[i] *= 0.85 + Math.random() * 0.3;
  return {
    h: new Uint32Array(entry.h),
    c: normalizeColorVec(qC),
    g: normalizeGrayVec(qG)
  };
}

async function main() {
  const hashDB = buildHashDB();
  const cardsRaw = loadJson('public/data/cards.json');
  const cardDB = {
    cards: Array.isArray(cardsRaw) ? cardsRaw : cardsRaw.cards
  };

  const entries = hashDB.entries;
  const sampleSize = Math.min(200, entries.length);
  const sample = entries.slice(0, sampleSize);

  let top1 = 0;
  let top3 = 0;
  let top5 = 0;
  const gaps = [];

  for (const entry of sample) {
    const query = perturb(entry);
    const ranked = rankCardsWithinFacts(hashDB, query, cardDB.cards);
    if (!ranked.length) continue;

    const bestId = ranked[0].card.id;
    const topIds = ranked.slice(0, 5).map(c => c.card.id);
    const gap = ranked[0].confidence - (ranked[1] ? ranked[1].confidence : 0);
    gaps.push(gap);

    if (bestId === entry.id) top1++;
    if (topIds.slice(0, 3).includes(entry.id)) top3++;
    if (topIds.slice(0, 5).includes(entry.id)) top5++;
  }

  const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
  console.log(`Benchmark: ${sampleSize} cards`);
  console.log(
    `  Top-1 accuracy:   ${top1}/${sampleSize} (${Math.round((100 * top1) / sampleSize)}%)`
  );
  console.log(
    `  Top-3 accuracy:   ${top3}/${sampleSize} (${Math.round((100 * top3) / sampleSize)}%)`
  );
  console.log(
    `  Top-5 accuracy:   ${top5}/${sampleSize} (${Math.round((100 * top5) / sampleSize)}%)`
  );
  console.log(`  Avg best-second gap: ${avgGap.toFixed(3)}`);
}

main().catch(e => {
  console.error('Benchmark failed:', e);
  process.exit(1);
});
