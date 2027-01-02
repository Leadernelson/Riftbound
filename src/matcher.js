let cachedHashes = null;

export function decodeBase64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function bytesToUint32Array(bytes) {
  const out = new Uint32Array(bytes.length >> 2);
  for (let i = 0; i < out.length; i++) {
    const o = i << 2;
    out[i] = bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24);
  }
  return out;
}

export function normalizeColor(bytes) {
  // Normalize RGB grid by mean brightness so darker/brighter lighting compares fairly
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) sum += bytes[i];
  const mean = sum / bytes.length || 1;
  const out = new Float32Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = bytes[i] / mean;
  return out;
}

export function normalizeGray(bytes) {
  // Mean-center and unit-length normalize for fast cosine/NCC dot product
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) sum += bytes[i];
  const mean = sum / bytes.length;
  const out = new Float32Array(bytes.length);
  let normSq = 0;
  for (let i = 0; i < bytes.length; i++) {
    const v = bytes[i] - mean;
    out[i] = v;
    normSq += v * v;
  }
  const inv = normSq > 1e-6 ? 1 / Math.sqrt(normSq) : 0;
  for (let i = 0; i < bytes.length; i++) out[i] *= inv;
  return out;
}

// Min-max contrast stretch for low-contrast / uneven-lighting frames
function contrastStretch(bytes) {
  let min = 255;
  let max = 0;
  for (let i = 0; i < bytes.length; i++) {
    const v = bytes[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const range = max - min;
  if (range < 1) return new Float32Array(bytes);
  const out = new Float32Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = ((bytes[i] - min) / range) * 255;
  return out;
}

// Gray-world white balance: scale R/G/B so the frame's mean is neutral gray,
// neutralizing warm indoor / cool daylight color casts before descriptors.
function grayWorldNormalize(rgba, width, height) {
  const len = width * height * 4;
  let rSum = 0,
    gSum = 0,
    bSum = 0;
  for (let i = 0; i < len; i += 4) {
    rSum += rgba[i];
    gSum += rgba[i + 1];
    bSum += rgba[i + 2];
  }
  const n = width * height;
  const meanR = rSum / n || 1;
  const meanG = gSum / n || 1;
  const meanB = bSum / n || 1;
  const grayMean = (meanR + meanG + meanB) / 3;
  const sr = grayMean / meanR;
  const sg = grayMean / meanG;
  const sb = grayMean / meanB;
  const out = new Uint8ClampedArray(rgba);
  for (let i = 0; i < len; i += 4) {
    out[i] = Math.min(255, Math.max(0, rgba[i] * sr));
    out[i + 1] = Math.min(255, Math.max(0, rgba[i + 1] * sg));
    out[i + 2] = Math.min(255, Math.max(0, rgba[i + 2] * sb));
  }
  return out;
}

// Clamp specular highlight / glare pixels so foil or sleeved cards don't
// dominate the descriptor with near-white reflections.
function clampGlare(bytes, threshold = 245) {
  const out = new Uint8Array(bytes);
  for (let i = 0; i < out.length; i++) {
    if (out[i] > threshold) out[i] = threshold;
  }
  return out;
}

// Fast 32-bit Hamming weight (popcount)
function popcount32(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return (x * 0x01010101) >>> 24;
}

// Printed Might (top-right) and Power (top-left cost number; stored as
// `energy` in cards.json) sit in fixed card corners. Small feature patches of
// those corners are precomputed per card so the scanner can read the card's
// facts and group cards by them. "Power" here is the big number a player reads
// top-left, not the smaller power-pip cost.
export const STAT_BOXES = {
  // Top-right number slot (excludes the faction icon on the left).
  might: { u0: 0.73, v0: 0, u1: 1, v1: 0.12 },
  // Tight crop around the top-left cost number so orb art doesn't dominate.
  power: { u0: 0.018, v0: 0.008, u1: 0.12, v1: 0.087 }
};
export const STAT_PATCH = { mw: 24, mh: 12, pw: 16, ph: 16, pad: 4 };
// Power uses a high-pass filter to suppress the orb background; Might uses
// gradient magnitude to suppress the banner and focus on glyph edges.
export const STAT_FEATURES = { might: 'gradient', power: 'highpass', hpRadius: 2 };
// An auto-read value is only trusted when its best exemplar match is strong
// and clearly ahead of the runner-up value; otherwise the player picks it.
export const STAT_READ_MIN = 0.66;
export const STAT_READ_MARGIN = 0.045;

function statGrayFromRgba(rgba, width, height) {
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const v = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    gray[i] = v > 245 ? 245 : v;
  }
  return gray;
}

function boxBlur(gray, width, height, radius) {
  const tmp = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  const count = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let x = -radius; x <= radius; x++) {
      sum += gray[y * width + Math.min(width - 1, Math.max(0, x))];
    }
    for (let x = 0; x < width; x++) {
      tmp[y * width + x] = sum / count;
      sum -= gray[y * width + Math.min(width - 1, Math.max(0, x - radius))];
      sum += gray[y * width + Math.min(width - 1, Math.max(0, x + radius + 1))];
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let y = -radius; y <= radius; y++) {
      sum += tmp[Math.min(height - 1, Math.max(0, y)) * width + x];
    }
    for (let y = 0; y < height; y++) {
      out[y * width + x] = sum / count;
      sum -= tmp[Math.min(height - 1, Math.max(0, y - radius)) * width + x];
      sum += tmp[Math.min(height - 1, Math.max(0, y + radius + 1)) * width + x];
    }
  }
  return out;
}

function gradientMagnitude(gray, width, height) {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const xl = Math.max(0, x - 1);
      const xr = Math.min(width - 1, x + 1);
      const yu = Math.max(0, y - 1);
      const yd = Math.min(height - 1, y + 1);
      const dx = gray[y * width + xr] - gray[y * width + xl];
      const dy = gray[yd * width + x] - gray[yu * width + x];
      out[y * width + x] = Math.hypot(dx, dy);
    }
  }
  return out;
}

function applyStatFeature(gray, width, height, kind) {
  if (kind === 'gradient') return gradientMagnitude(gray, width, height);
  if (kind === 'highpass') {
    const blur = boxBlur(gray, width, height, STAT_FEATURES.hpRadius);
    const out = new Float32Array(gray.length);
    for (let i = 0; i < out.length; i++) out[i] = gray[i] - blur[i];
    return out;
  }
  return gray;
}

// Feature-transform a grayscale patch, contrast-stretch it and pack it as
// 4-bit values (base64). Robust 2–98% clipping keeps one bright glare pixel
// from crushing the rest of the patch to a single quantization step.
export function packStatPatch(rgba, width, height, kind = 'raw') {
  const gray = statGrayFromRgba(rgba, width, height);
  const feat = applyStatFeature(gray, width, height, kind);
  const sorted = Float32Array.from(feat).sort();
  const n = sorted.length;
  const lo = sorted[Math.floor((n - 1) * 0.02)];
  const hi = sorted[Math.ceil((n - 1) * 0.98)];
  const range = hi - lo || 1;
  const bytes = new Uint8Array((n + 1) >> 1);
  for (let i = 0; i < n; i++) {
    const q = Math.max(0, Math.min(15, Math.round(((feat[i] - lo) / range) * 15)));
    if (i & 1) bytes[i >> 1] |= q;
    else bytes[i >> 1] |= q << 4;
  }
  return btoa(String.fromCharCode(...bytes));
}

export function decodeStatPatch(b64, width, height) {
  const bytes = decodeBase64(b64);
  const count = width * height;
  const gray = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const byte = bytes[i >> 1] || 0;
    const q = i & 1 ? byte & 15 : byte >> 4;
    gray[i] = (q / 15) * 255;
  }
  return normalizeGray(gray);
}

export async function loadCardHashes() {
  if (cachedHashes) return cachedHashes;
  const base =
    (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';
  const res = await fetch(`${base}data/card-hashes.json`);
  if (!res.ok) throw new Error(`Failed to load card hashes: ${res.status} ${res.statusText}`);
  const raw = await res.json();
  const stat = raw.stat && raw.stat.mw ? { pad: 4, ...raw.stat } : null;
  const entries = raw.cards.map(c => {
    const entry = {
      id: c.id,
      h: bytesToUint32Array(decodeBase64(c.h)),
      c: normalizeColor(decodeBase64(c.c)),
      g: normalizeGray(decodeBase64(c.g))
    };
    if (stat && c.sm) entry.statM = decodeStatPatch(c.sm, stat.mw, stat.mh);
    if (stat && c.sp) entry.statP = decodeStatPatch(c.sp, stat.pw, stat.ph);
    return entry;
  });
  cachedHashes = {
    version: raw.version,
    inset: raw.inset ?? 0.04,
    entries,
    byId: new Map(entries.map(e => [e.id, e])),
    stat
  };
  return cachedHashes;
}

export function computeFrameDescriptor(rgba, width, height) {
  // Neutralize lighting color casts (gray-world) so warm indoor / cool daylight
  // doesn't shift the color-grid descriptor.
  rgba = grayWorldNormalize(rgba, width, height);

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
  const dGrayStr = contrastStretch(dGray);
  const hashBytes = new Uint8Array(32);
  let bitIdx = 0;
  for (let y = 0; y < dH; y++) {
    for (let x = 0; x < dW - 1; x++) {
      if (dGrayStr[y * dW + x + 1] > dGrayStr[y * dW + x]) {
        hashBytes[bitIdx >> 3] |= 1 << (bitIdx & 7);
      }
      bitIdx++;
    }
  }

  // 2. 4x4 RGB average color grid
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
      const inv = 1 / Math.max(1, n);
      colorBytes[o] = Math.round(rSum * inv);
      colorBytes[o + 1] = Math.round(gSum * inv);
      colorBytes[o + 2] = Math.round(bSum * inv);
    }
  }

  // 3. 8x8 grayscale vector for NCC re-ranking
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
    h: bytesToUint32Array(hashBytes),
    c: normalizeColor(colorBytes),
    g: normalizeGray(contrastStretch(clampGlare(grayBytes)))
  };
}

// --- Card facts: the three printed values the player can see at a glance ---
// Domain (colour), Power (big top-left number; card.energy in the data) and
// Might (top-right number). Suggestions are always restricted to cards that
// satisfy the confirmed facts; visual similarity only orders that bucket.

export const DOMAINS = ['Calm', 'Fury', 'Body', 'Chaos', 'Mind', 'Order', 'Colorless'];
export const FACT_NONE = 'none';

export function getCardDomains(card) {
  const list = Array.isArray(card?.domains) ? card.domains.filter(Boolean) : [];
  if (list.length) return list;
  return card?.domain ? [card.domain] : [];
}

export function cardFactValue(card, fact) {
  const raw = fact === 'power' ? card?.energy : card?.might;
  return raw == null ? FACT_NONE : Number(raw);
}

// `facts` holds any of { domain, power, might }; null means "Any" and
// FACT_NONE ('none') means the card has no number printed there.
export function cardMatchesFacts(card, facts = {}) {
  const { domain = null, power = null, might = null } = facts || {};
  if (domain) {
    const domains = getCardDomains(card);
    // A handful of cards have no domain metadata; keep them reachable under
    // every domain instead of filtering them out everywhere.
    if (domains.length && !domains.includes(domain)) return false;
  }
  if (power != null && String(cardFactValue(card, 'power')) !== String(power)) return false;
  if (might != null && String(cardFactValue(card, 'might')) !== String(might)) return false;
  return true;
}

export function filterCardsByFacts(cards, facts) {
  return (cards || []).filter(card => cardMatchesFacts(card, facts));
}

function descriptorSimilarity(entry, qH, qC, qG) {
  let ham = 0;
  for (let k = 0; k < 8; k++) ham += popcount32(qH[k] ^ entry.h[k]);
  const hashSim = 1 - ham / 256;

  let colDiff = 0;
  const ec = entry.c;
  for (let k = 0; k < 48; k++) colDiff += Math.abs(qC[k] - ec[k]);
  const colorSim = Math.max(0, 1 - colDiff / 48 / 0.8);

  let ncc = 0;
  const eg = entry.g;
  for (let k = 0; k < 64; k++) ncc += qG[k] * eg[k];
  const nccSim = Math.max(0, (ncc + 1) * 0.5);

  return {
    confidence: 0.4 * hashSim + 0.35 * colorSim + 0.25 * nccSim,
    hashSim,
    colorSim,
    nccSim
  };
}

// Best visual match across every card, without sorting. Used to pick the
// best-aligned crop of a captured frame before facts are applied.
export function bestVisualMatch(hashDB, descriptor) {
  if (!hashDB?.entries?.length || !descriptor) return null;
  const qH = descriptor.h;
  const qC = descriptor.c;
  const qG = descriptor.g;
  let best = null;
  for (const entry of hashDB.entries) {
    const sim = descriptorSimilarity(entry, qH, qC, qG);
    if (!best || sim.confidence > best.confidence) {
      best = { entry, ...sim };
    }
  }
  return best;
}

// Rank only the cards that already satisfy the facts bucket. Every card in
// `cards` is returned (weak visual scores are not hidden), best match first.
export function rankCardsWithinFacts(hashDB, descriptor, cards) {
  if (!hashDB || !descriptor || !cards?.length) return [];
  const byId = hashDB.byId || new Map(hashDB.entries.map(e => [e.id, e]));
  const qH = descriptor.h;
  const qC = descriptor.c;
  const qG = descriptor.g;
  const ranked = [];
  for (const card of cards) {
    const entry = byId.get(card.id);
    if (!entry) continue;
    ranked.push({ card, ...descriptorSimilarity(entry, qH, qC, qG) });
  }
  ranked.sort((a, b) => b.confidence - a.confidence);
  // Expose the top-vs-runner-up gap so callers can gate automatic actions on
  // ambiguity without re-sorting the bucket.
  const topMargin = ranked.length > 1 ? ranked[0].confidence - ranked[1].confidence : 1;
  ranked.forEach((item, index) => {
    item.margin = index === 0 ? topMargin : 0;
  });
  return ranked;
}

// --- Reading Power / Might from a captured frame ---

function statTexture(patch, width, height) {
  if (!patch || patch.width !== width || patch.height !== height) return null;
  return statGrayFromRgba(patch.rgba, width, height);
}

// Turn captured Power/Might regions (with `pad` pixels of slack on every side)
// into probe textures, applying the same feature transform stored for each
// stat. Returns null when the captures are missing or malformed.
export function computeStatProbe(stat, patches) {
  if (!stat || !patches) return null;
  const pad = stat.pad ?? 4;
  const mw = stat.mw + pad * 2;
  const mh = stat.mh + pad * 2;
  const pw = stat.pw + pad * 2;
  const ph = stat.ph + pad * 2;
  const mGray = statTexture(patches.might, mw, mh);
  const pGray = statTexture(patches.power, pw, ph);
  if (!mGray || !pGray) return null;
  const m = applyStatFeature(mGray, mw, mh, STAT_FEATURES.might);
  const p = applyStatFeature(pGray, pw, ph, STAT_FEATURES.power);
  return { m, p, mw: stat.mw, mh: stat.mh, pw: stat.pw, ph: stat.ph, pad };
}

// Pre-normalize every sub-window of a padded probe texture so candidate
// comparison is just a dot product per window.
function normalizedWindows(tex, texW, texH, pw, ph, pad) {
  const n = pw * ph;
  const windows = [];
  for (let oy = 0; oy <= pad * 2; oy++) {
    for (let ox = 0; ox <= pad * 2; ox++) {
      const win = new Float32Array(n);
      let sum = 0;
      for (let y = 0; y < ph; y++) {
        const base = (oy + y) * texW + ox;
        for (let x = 0; x < pw; x++) {
          const v = tex[base + x];
          win[y * pw + x] = v;
          sum += v;
        }
      }
      const mean = sum / n;
      let normSq = 0;
      for (let i = 0; i < n; i++) {
        const v = win[i] - mean;
        win[i] = v;
        normSq += v * v;
      }
      const inv = normSq > 1e-6 ? 1 / Math.sqrt(normSq) : 0;
      for (let i = 0; i < n; i++) win[i] *= inv;
      windows.push(win);
    }
  }
  return windows;
}

function bestWindowNcc(windows, ref) {
  let best = -1;
  for (const win of windows) {
    let dot = 0;
    for (let i = 0; i < ref.length; i++) dot += win[i] * ref[i];
    if (dot > best) best = dot;
  }
  return Math.max(0, Math.min(1, (best + 1) * 0.5));
}

function classifyProbeValue(windows, exemplars) {
  if (!windows || !exemplars?.length) return null;
  const bestByValue = new Map();
  for (const { value, patch } of exemplars) {
    const score = bestWindowNcc(windows, patch);
    const prev = bestByValue.get(value);
    if (prev == null || score > prev) bestByValue.set(value, score);
  }
  const ordered = [...bestByValue.entries()].sort((a, b) => b[1] - a[1]);
  if (!ordered.length) return null;
  const [value, score] = ordered[0];
  const runnerUp = ordered[1]?.[1] ?? 0;
  const margin = score - runnerUp;
  if (score < STAT_READ_MIN) return null;
  if (ordered.length > 1 && margin < STAT_READ_MARGIN) return null;
  return { value, score, margin };
}

// Read the printed Power and Might numbers from a probe by comparing it with
// the exemplar patches of the cards in the given entries (usually the chosen
// domain). Cards with no printed number contribute FACT_NONE exemplars so
// icons/legends/spells don't get misread as a digit. A fact comes back null
// when the read is weak or ambiguous, so the player can set it by hand.
export function readFactsFromProbe(probe, entries, cardDB) {
  const out = { power: null, might: null };
  if (!probe || !entries?.length || !cardDB) return out;
  const byId = cardDB.byId || new Map((cardDB.cards || []).map(c => [c.id, c]));
  const pad = probe.pad;
  const winP = normalizedWindows(
    probe.p,
    probe.pw + pad * 2,
    probe.ph + pad * 2,
    probe.pw,
    probe.ph,
    pad
  );
  const winM = normalizedWindows(
    probe.m,
    probe.mw + pad * 2,
    probe.mh + pad * 2,
    probe.mw,
    probe.mh,
    pad
  );
  const powerExemplars = [];
  const mightExemplars = [];
  for (const entry of entries) {
    const card = byId.get(entry.id);
    if (!card) continue;
    if (entry.statP) {
      powerExemplars.push({
        value: card.energy != null ? Number(card.energy) : FACT_NONE,
        patch: entry.statP
      });
    }
    if (entry.statM) {
      mightExemplars.push({
        value: card.might != null ? Number(card.might) : FACT_NONE,
        patch: entry.statM
      });
    }
  }
  out.power = classifyProbeValue(winP, powerExemplars);
  out.might = classifyProbeValue(winM, mightExemplars);
  return out;
}
