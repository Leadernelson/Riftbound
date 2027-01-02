import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  rankCardsWithinFacts,
  decodeBase64,
  bytesToUint32Array,
  normalizeColor,
  normalizeGray
} from '../src/matcher.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

// Deterministic pseudo-random generator so CI runs are stable.
function makeRng(seed = 12345) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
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

function perturbBaseline(entry, rng) {
  const qC = new Float32Array(entry.c);
  const qG = new Float32Array(entry.g);
  for (let i = 0; i < qC.length; i++) qC[i] *= 0.85 + rng() * 0.3;
  for (let i = 0; i < qG.length; i++) qG[i] *= 0.85 + rng() * 0.3;
  return { h: new Uint32Array(entry.h), c: normalizeColorVec(qC), g: normalizeGrayVec(qG) };
}

function perturbGlare(entry, rng) {
  const qC = new Float32Array(entry.c);
  const qG = new Float32Array(entry.g);
  // Simulate a specular patch on part of the card by saturating a quadrant.
  for (let i = 0; i < qC.length; i++) qC[i] *= 0.9 + rng() * 0.2;
  for (let i = 0; i < qG.length; i++) qG[i] *= 0.9 + rng() * 0.2;
  const start = Math.floor(rng() * (qG.length - 16));
  for (let i = start; i < Math.min(qG.length, start + 16); i++) qG[i] = 255;
  for (let i = Math.floor(start / 2); i < Math.min(qC.length, Math.floor(start / 2) + 12); i++) {
    qC[i] = 255;
  }
  return { h: new Uint32Array(entry.h), c: normalizeColorVec(qC), g: normalizeGrayVec(qG) };
}

function perturbBlur(entry, rng) {
  const qC = new Float32Array(entry.c);
  const qG = new Float32Array(entry.g);
  for (let i = 0; i < qC.length; i++) qC[i] *= 0.95 + rng() * 0.1;
  for (let i = 0; i < qG.length; i++) qG[i] *= 0.95 + rng() * 0.1;
  // Simple 3-point smoothing on the 8x8 gray vector.
  const smoothed = new Float32Array(qG.length);
  for (let i = 0; i < qG.length; i++) {
    const prev = qG[Math.max(0, i - 1)];
    const next = qG[Math.min(qG.length - 1, i + 1)];
    smoothed[i] = (prev + qG[i] + next) / 3;
  }
  return { h: new Uint32Array(entry.h), c: normalizeColorVec(qC), g: normalizeGrayVec(smoothed) };
}

const scenarios = {
  baseline: perturbBaseline,
  glare: perturbGlare,
  blur: perturbBlur
};

async function runScenario(name, perturbFn, hashDB, cardDB, sampleSize, seed) {
  const rng = makeRng(seed);
  const sample = hashDB.entries.slice(0, sampleSize);
  let top1 = 0;
  let top3 = 0;
  let top5 = 0;
  const gaps = [];
  for (const entry of sample) {
    const query = perturbFn(entry, rng);
    const ranked = rankCardsWithinFacts(hashDB, query, cardDB.cards);
    if (!ranked.length) continue;
    const topIds = ranked.slice(0, 5).map(c => c.card.id);
    const gap = ranked[0].confidence - (ranked[1] ? ranked[1].confidence : 0);
    gaps.push(gap);
    if (ranked[0].card.id === entry.id) top1++;
    if (topIds.slice(0, 3).includes(entry.id)) top3++;
    if (topIds.slice(0, 5).includes(entry.id)) top5++;
  }
  const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
  return { name, sampleSize, top1, top3, top5, avgGap };
}

async function main() {
  const hashDB = buildHashDB();
  const cardsRaw = loadJson('public/data/cards.json');
  const cardDB = {
    cards: Array.isArray(cardsRaw) ? cardsRaw : cardsRaw.cards
  };

  const sampleSize = Math.min(200, hashDB.entries.length);

  for (const [name, perturbFn] of Object.entries(scenarios)) {
    const result = await runScenario(name, perturbFn, hashDB, cardDB, sampleSize, 42);
    console.log(`Benchmark [${result.name}]: ${result.sampleSize} cards`);
    console.log(
      `  Top-1 accuracy:   ${result.top1}/${result.sampleSize} (${Math.round((100 * result.top1) / result.sampleSize)}%)`
    );
    console.log(
      `  Top-3 accuracy:   ${result.top3}/${result.sampleSize} (${Math.round((100 * result.top3) / result.sampleSize)}%)`
    );
    console.log(
      `  Top-5 accuracy:   ${result.top5}/${result.sampleSize} (${Math.round((100 * result.top5) / result.sampleSize)}%)`
    );
    console.log(`  Avg best-second gap: ${result.avgGap.toFixed(3)}`);
  }
}

main().catch(e => {
  console.error('Benchmark failed:', e);
  process.exit(1);
});
