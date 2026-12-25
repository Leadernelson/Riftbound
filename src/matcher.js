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
  for (let i = 0; i < bytes.length; i++) {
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

// Printed Might (top-right shield) and Power (top-left pips) sit in fixed card
// corners. Small grayscale patches of those regions are precomputed per card
// and re-checked against the camera frame to separate visually close matches.
export const STAT_BOXES = {
  might: { u0: 0.73, v0: 0, u1: 1, v1: 0.12 },
  power: { u0: 0, v0: 0.1, u1: 0.095, v1: 0.285 }
};
export const STAT_PATCH = { mw: 24, mh: 12, pw: 8, ph: 20, pad: 4 };
// Max confidence shift from stat verification (relative to the best stat match)
const STAT_WEIGHT = 0.35;

function statGrayFromRgba(rgba, width, height) {
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    const v = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    gray[i] = v > 245 ? 245 : v;
  }
  return gray;
}

// Contrast-stretch a grayscale patch and pack it as 4-bit values (base64).
export function packStatPatch(rgba, width, height) {
  const stretched = contrastStretch(statGrayFromRgba(rgba, width, height));
  const count = width * height;
  const bytes = new Uint8Array((count + 1) >> 1);
  for (let i = 0; i < count; i++) {
    const q = Math.max(0, Math.min(15, Math.round((stretched[i] / 255) * 15)));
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
      domain: c.domain || 'Colorless',
      h: bytesToUint32Array(decodeBase64(c.h)),
      c: normalizeColor(decodeBase64(c.c)),
      g: normalizeGray(decodeBase64(c.g))
    };
    if (stat && c.sm && c.sp) {
      entry.statM = decodeStatPatch(c.sm, stat.mw, stat.mh);
      entry.statP = decodeStatPatch(c.sp, stat.pw, stat.ph);
    }
    return entry;
  });
  cachedHashes = {
    version: raw.version,
    inset: raw.inset ?? 0.04,
    entries,
    domainSignatures: raw.domainSignatures || {},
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

// Classify the camera frame's domain by nearest precomputed domain color signature.
// Returns { domain, margin } where margin = secondBestDistance - bestDistance.
// A small margin means the domain is ambiguous and we should not pre-filter.
export function classifyDomain(descriptorColor, domainSignatures) {
  const signatures = domainSignatures || {};
  const domains = Object.keys(signatures);
  if (!domains.length) return { domain: null, margin: 0 };

  let bestDomain = null;
  let bestDist = Infinity;
  let secondDist = Infinity;

  for (const d of domains) {
    const sig = signatures[d];
    let dist = 0;
    for (let k = 0; k < 48; k++) dist += Math.abs(descriptorColor[k] - sig[k]);
    dist /= 48;
    if (dist < bestDist) {
      secondDist = bestDist;
      bestDist = dist;
      bestDomain = d;
    } else if (dist < secondDist) {
      secondDist = dist;
    }
  }

  const margin = secondDist - bestDist;
  return { domain: bestDomain, margin };
}

export function matchCardFrame(hashDB, descriptor, cardDB, domain, strictDomain = false) {
  if (!hashDB || !descriptor || !cardDB) return null;
  const byId = new Map(cardDB.cards.map(c => [c.id, c]));
  const qH = descriptor.h;
  const qC = descriptor.c;
  const qG = descriptor.g;

  // Domain handling:
  // - strictDomain (user explicitly picked a non-Colorless domain): restrict
  //   the search to that domain. Safe because the domain is a user choice,
  //   not an automatic guess, so a misclassification can't lock the real
  //   card out.
  // - otherwise (All, or auto-classified): always search every card and apply
  //   a small soft boost/penalty so a wrong guess never eliminates the
  //   correct card.
  let entries = hashDB.entries;
  if (strictDomain && domain && domain !== 'Colorless') {
    const filtered = entries.filter(e => e.domain === domain);
    if (filtered.length) entries = filtered;
  }
  const domainBoost = !strictDomain && domain && domain !== 'Colorless' ? 1.12 : 1;
  const domainPenalty = !strictDomain && domain && domain !== 'Colorless' ? 0.92 : 1;

  // Stage 1: coarse score across all entries using dHash Hamming + brightness-normalized color L1
  const coarse = new Array(entries.length);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    let ham = 0;
    for (let k = 0; k < 8; k++) {
      ham += popcount32(qH[k] ^ e.h[k]);
    }
    const hashSim = 1 - ham / 256; // 0..1

    let colDiff = 0;
    const ec = e.c;
    for (let k = 0; k < 48; k++) {
      colDiff += Math.abs(qC[k] - ec[k]);
    }
    // Typical same-card diff is < 0.22 per channel; clamp into 0..1 similarity
    const colorSim = Math.max(0, 1 - colDiff / 48 / 0.8);

    let score = 0.5 * hashSim + 0.5 * colorSim;
    if (!strictDomain && domain && domain !== 'Colorless') {
      score *= e.domain === domain ? domainBoost : domainPenalty;
    }
    coarse[i] = { idx: i, score, hashSim, colorSim };
  }

  coarse.sort((a, b) => b.score - a.score);

  // Stage 2: re-rank top 30 using NCC (normalized cross-correlation) on 8x8 grayscale
  const topN = Math.min(60, coarse.length);
  const refined = [];
  for (let i = 0; i < topN; i++) {
    const item = coarse[i];
    const e = entries[item.idx];
    let ncc = 0;
    const eg = e.g;
    for (let k = 0; k < 64; k++) ncc += qG[k] * eg[k];
    const nccSim = Math.max(0, (ncc + 1) * 0.5); // map [-1,1] -> [0,1]

    const confidence = 0.4 * item.hashSim + 0.35 * item.colorSim + 0.25 * nccSim;
    const card = byId.get(e.id);
    if (card) {
      refined.push({
        card,
        confidence,
        hashSim: item.hashSim,
        colorSim: item.colorSim,
        nccSim,
        statM: e.statM,
        statP: e.statP
      });
    }
  }

  refined.sort((a, b) => b.confidence - a.confidence);
  if (!refined.length) return null;

  return {
    best: refined[0],
    second: refined[1] || null,
    topCandidates: refined.slice(0, 5),
    allCandidates: refined
  };
}

function statTexture(patch, width, height) {
  if (!patch || patch.width !== width || patch.height !== height) return null;
  return statGrayFromRgba(patch.rgba, width, height);
}

// Turn captured Might/Power regions (with `pad` pixels of slack on every side)
// into probe textures. Returns null when the captures are missing or malformed.
export function computeStatProbe(stat, patches) {
  if (!stat || !patches) return null;
  const pad = stat.pad ?? 4;
  const m = statTexture(patches.might, stat.mw + pad * 2, stat.mh + pad * 2);
  const p = statTexture(patches.power, stat.pw + pad * 2, stat.ph + pad * 2);
  if (!m || !p) return null;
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

// Re-rank the best visual candidates with the printed Might/Power check. Only
// relative differences matter: the candidate whose stat patches fit the probe
// best keeps its visual confidence, while weaker fits are pulled down. A wider
// pool than the displayed five lets a visually close runner-up recover.
export function rerankWithStats(result, probe, limit = 24) {
  if (!result || !probe) return result;
  const source = result.allCandidates || result.topCandidates || [];
  if (source.length < 2) return result;
  const candidates = source.slice(0, Math.max(2, limit));
  const winM = normalizedWindows(
    probe.m,
    probe.mw + probe.pad * 2,
    probe.mh + probe.pad * 2,
    probe.mw,
    probe.mh,
    probe.pad
  );
  const winP = normalizedWindows(
    probe.p,
    probe.pw + probe.pad * 2,
    probe.ph + probe.pad * 2,
    probe.pw,
    probe.ph,
    probe.pad
  );
  const scores = candidates.map(c => {
    if (!c.statM || !c.statP) return null;
    return 0.65 * bestWindowNcc(winM, c.statM) + 0.35 * bestWindowNcc(winP, c.statP);
  });
  const known = scores.filter(s => s != null);
  if (!known.length) return result;
  const bestStat = Math.max(...known);
  const reranked = candidates
    .map((c, idx) => {
      const s = scores[idx];
      const base = c.baseConfidence ?? c.confidence;
      const bonus = s == null ? 0 : STAT_WEIGHT * (s - bestStat);
      return {
        ...c,
        baseConfidence: base,
        statSimilarity: s,
        confidence: Math.max(0, Math.min(1, base + bonus)),
        _order: idx
      };
    })
    .sort((a, b) => b.confidence - a.confidence || a._order - b._order)
    .map(({ _order, ...rest }) => rest);
  return {
    best: reranked[0],
    second: reranked[1] || null,
    topCandidates: reranked.slice(0, 5),
    allCandidates: reranked
  };
}
