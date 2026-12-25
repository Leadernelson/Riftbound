import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { fileURLToPath } from 'url';
import { STAT_BOXES, STAT_PATCH, packStatPatch } from '../src/matcher.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const CARDS_PATH = path.join(ROOT, 'public', 'data', 'cards.json');
const OUT_PATH = path.join(ROOT, 'public', 'data', 'card-hashes.json');

const CONCURRENCY = 16;
const RETRIES = 3;
const INSET = 0.04; // Crop 4% off each edge to ignore rounded black outer border jitter

// Compute compact visual descriptor from raw RGBA buffer of size (W x H)
function computeDescriptorFromRgba(rgba, width, height) {
  // 1. 17x16 grayscale for 256-bit dHash
  const dW = 17,
    dH = 16;
  const dGray = new Float32Array(dW * dH);
  for (let y = 0; y < dH; y++) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / dH));
    for (let x = 0; x < dW; x++) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / dW));
      const idx = (sy * width + sx) * 4;
      dGray[y * dW + x] = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
    }
  }
  const hashBytes = new Uint8Array(32);
  let bitIdx = 0;
  for (let y = 0; y < dH; y++) {
    for (let x = 0; x < dW - 1; x++) {
      const left = dGray[y * dW + x];
      const right = dGray[y * dW + x + 1];
      if (right > left) {
        hashBytes[bitIdx >> 3] |= 1 << (bitIdx & 7);
      }
      bitIdx++;
    }
  }

  // 2. 4x4 RGB average color grid (48 bytes)
  const cW = 4,
    cH = 4;
  const colorBytes = new Uint8Array(cW * cH * 3);
  for (let cy = 0; cy < cH; cy++) {
    const y0 = Math.floor((cy * height) / cH);
    const y1 = Math.floor(((cy + 1) * height) / cH);
    for (let cx = 0; cx < cW; cx++) {
      const x0 = Math.floor((cx * width) / cW);
      const x1 = Math.floor(((cx + 1) * width) / cW);
      let rSum = 0,
        gSum = 0,
        bSum = 0,
        n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * width + x) * 4;
          rSum += rgba[idx];
          gSum += rgba[idx + 1];
          bSum += rgba[idx + 2];
          n++;
        }
      }
      const o = (cy * cW + cx) * 3;
      colorBytes[o] = Math.round(rSum / Math.max(1, n));
      colorBytes[o + 1] = Math.round(gSum / Math.max(1, n));
      colorBytes[o + 2] = Math.round(bSum / Math.max(1, n));
    }
  }

  // 3. 8x8 grayscale vector (64 bytes) for NCC re-ranking
  const gW = 8,
    gH = 8;
  const grayBytes = new Uint8Array(gW * gH);
  for (let gy = 0; gy < gH; gy++) {
    const y0 = Math.floor((gy * height) / gH);
    const y1 = Math.floor(((gy + 1) * height) / gH);
    for (let gx = 0; gx < gW; gx++) {
      const x0 = Math.floor((gx * width) / gW);
      const x1 = Math.floor(((gx + 1) * width) / gW);
      let sum = 0,
        n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const idx = (y * width + x) * 4;
          sum += 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
          n++;
        }
      }
      grayBytes[gy * gW + gx] = Math.round(sum / Math.max(1, n));
    }
  }

  return {
    h: Buffer.from(hashBytes).toString('base64'),
    c: Buffer.from(colorBytes).toString('base64'),
    g: Buffer.from(grayBytes).toString('base64')
  };
}

async function fetchImageBuffer(url) {
  let lastErr;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      lastErr = err;
      await new Promise(r => setTimeout(r, 400 * attempt));
    }
  }
  throw lastErr;
}

async function processCard(card) {
  const buf = await fetchImageBuffer(card.image);
  const meta = await sharp(buf).metadata();
  const w = meta.width || 744;
  const h = meta.height || 1039;
  const left = Math.round(w * INSET);
  const top = Math.round(h * INSET);
  const cw = Math.max(1, w - left * 2);
  const ch = Math.max(1, h - top * 2);

  // Resize inner card region to 68x96 RGBA (keeps aspect ratio close to 63:88)
  const targetW = 68;
  const targetH = 96;
  const { data, info } = await sharp(buf)
    .extract({ left, top, width: cw, height: ch })
    .resize(targetW, targetH, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const desc = computeDescriptorFromRgba(data, info.width, info.height);
  // Portrait cards keep Might top-right and Power under the energy cost.
  // Landscape battlefields skip the stat patches and scan on visuals only.
  let sm = null;
  let sp = null;
  if (h > w) {
    sm = await computeStatPatch(
      buf,
      w,
      h,
      left,
      top,
      cw,
      ch,
      STAT_BOXES.might,
      STAT_PATCH.mw,
      STAT_PATCH.mh
    );
    sp = await computeStatPatch(
      buf,
      w,
      h,
      left,
      top,
      cw,
      ch,
      STAT_BOXES.power,
      STAT_PATCH.pw,
      STAT_PATCH.ph
    );
  }
  const entry = { id: card.id, domain: card.domain || 'Colorless', ...desc };
  if (sm && sp) {
    entry.sm = sm;
    entry.sp = sp;
  }
  return entry;
}

async function computeStatPatch(buf, imgW, imgH, left, top, cw, ch, box, targetW, targetH) {
  const x = left + Math.round(box.u0 * cw);
  const y = top + Math.round(box.v0 * ch);
  const width = Math.min(imgW - x, Math.round((box.u1 - box.u0) * cw));
  const height = Math.min(imgH - y, Math.round((box.v1 - box.v0) * ch));
  if (x < 0 || y < 0 || width < 2 || height < 2) return null;
  const { data } = await sharp(buf)
    .extract({ left: x, top: y, width, height })
    .resize(targetW, targetH, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return packStatPatch(data, targetW, targetH);
}

async function main() {
  const cards = JSON.parse(fs.readFileSync(CARDS_PATH, 'utf8'));
  console.log(`Building visual hashes for ${cards.length} cards (concurrency=${CONCURRENCY})...`);
  const results = new Array(cards.length);
  let nextIdx = 0;
  let done = 0;
  let failed = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= cards.length) return;
      const card = cards[idx];
      try {
        results[idx] = await processCard(card);
      } catch (err) {
        failed++;
        console.error(`Failed ${card.id} (${card.image}):`, err.message);
      }
      done++;
      if (done % 100 === 0 || done === cards.length) {
        console.log(`  ${done}/${cards.length} processed (${failed} failed)`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  const valid = results.filter(Boolean);

  // Precompute per-domain average color signatures for scan-time pre-filtering.
  // Each signature is a normalized 48-channel color grid (values around 1.0).
  const byDomain = {};
  for (const entry of valid) {
    const d = entry.domain || 'Colorless';
    if (!byDomain[d]) byDomain[d] = [];
    byDomain[d].push(entry);
  }
  const domainSignatures = {};
  for (const [d, entries] of Object.entries(byDomain)) {
    const sum = new Float32Array(48).fill(0);
    for (const e of entries) {
      const buf = Buffer.from(e.c, 'base64');
      for (let i = 0; i < 48; i++) sum[i] += buf[i];
    }
    const n = entries.length;
    const mean = new Float32Array(48);
    for (let i = 0; i < 48; i++) mean[i] = sum[i] / n;
    const mSum = mean.reduce((a, b) => a + b, 0) || 1;
    const normMean = new Float32Array(48);
    // Normalize by per-channel mean brightness (matches matcher.normalizeColor),
    // so values are around 1.0 and comparable to descriptor.c.
    const channelMean = mSum / 48;
    for (let i = 0; i < 48; i++) normMean[i] = mean[i] / channelMean;
    domainSignatures[d] = Array.from(normMean);
  }

  const payload = {
    version: 2,
    inset: INSET,
    count: valid.length,
    stat: { boxes: STAT_BOXES, ...STAT_PATCH },
    domainSignatures,
    cards: valid
  };
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload));
  const sizeKB = Math.round(fs.statSync(OUT_PATH).size / 1024);
  const withStats = valid.filter(e => e.sm && e.sp).length;
  console.log(
    `Wrote ${valid.length} card hashes to ${OUT_PATH} (${sizeKB} KB, ${withStats} with Might/Power patches)`
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
