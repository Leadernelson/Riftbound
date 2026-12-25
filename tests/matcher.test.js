import { describe, it, expect } from 'vitest';
import {
  matchCardFrame,
  packStatPatch,
  decodeStatPatch,
  computeStatProbe,
  rerankWithStats,
  STAT_PATCH
} from '../src/matcher.js';

const STAT_INFO = { ...STAT_PATCH };

function rawPatch(kind) {
  // Small high-contrast patterns standing in for printed Might / Power art.
  const { mw, mh, pw, ph } = STAT_PATCH;
  const make = (w, h, seed) => {
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let v;
        if (kind === 'a') v = (x + y + seed) % 2 ? 230 : 35;
        else if (kind === 'b') v = x < w / 2 ? 235 : 30;
        else v = y < h / 2 ? 225 : 45;
        const i = (y * w + x) * 4;
        rgba[i] = v;
        rgba[i + 1] = v;
        rgba[i + 2] = v;
        rgba[i + 3] = 255;
      }
    }
    return rgba;
  };
  return { might: make(mw, mh, 0), power: make(pw, ph, 1) };
}

function packedCardStats(kind) {
  const { mw, mh, pw, ph } = STAT_PATCH;
  const raw = rawPatch(kind);
  return {
    statM: decodeStatPatch(packStatPatch(raw.might, mw, mh), mw, mh),
    statP: decodeStatPatch(packStatPatch(raw.power, pw, ph), pw, ph)
  };
}

function paddedProbe(kind, shiftX = 1, shiftY = -1) {
  const { mw, mh, pw, ph, pad } = STAT_PATCH;
  const raw = rawPatch(kind);
  const build = (src, w, h) => {
    const outW = w + pad * 2;
    const outH = h + pad * 2;
    const rgba = new Uint8Array(outW * outH * 4);
    for (let i = 0; i < outW * outH; i++) {
      rgba[i * 4] = 85;
      rgba[i * 4 + 1] = 85;
      rgba[i * 4 + 2] = 85;
      rgba[i * 4 + 3] = 255;
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const si = (y * w + x) * 4;
        const di = ((y + pad + shiftY) * outW + (x + pad + shiftX)) * 4;
        rgba[di] = src[si];
        rgba[di + 1] = src[si + 1];
        rgba[di + 2] = src[si + 2];
      }
    }
    return { rgba, width: outW, height: outH };
  };
  return computeStatProbe(STAT_INFO, {
    might: build(raw.might, mw, mh),
    power: build(raw.power, pw, ph)
  });
}

function buildHashDB(statKinds) {
  const zeroHash = new Uint32Array(8);
  const flatColor = new Float32Array(48).fill(1);
  // Unit vector for NCC; each candidate's g yields a slightly lower dot.
  const entries = statKinds.map(({ id, kind, gValue }) => ({
    id,
    domain: 'Fury',
    h: zeroHash,
    c: flatColor,
    g: new Float32Array(64).fill(gValue),
    ...packedCardStats(kind)
  }));
  return { entries, domainSignatures: {} };
}

function makeQuery() {
  return {
    h: new Uint32Array(8),
    c: new Float32Array(48).fill(1),
    g: new Float32Array(64).fill(0.125)
  };
}

describe('stat-patch descriptors', () => {
  it('packs, decodes and keeps distinct patterns separate', () => {
    const { mw, mh } = STAT_PATCH;
    const a = rawPatch('a');
    const b = rawPatch('b');
    const aEncoded = packStatPatch(a.might, mw, mh);
    const bEncoded = packStatPatch(b.might, mw, mh);
    expect(aEncoded).not.toBe(bEncoded);

    const aDecoded = decodeStatPatch(aEncoded, mw, mh);
    const bDecoded = decodeStatPatch(bEncoded, mw, mh);
    expect(aDecoded).toHaveLength(mw * mh);
    let selfDot = 0;
    for (let i = 0; i < aDecoded.length; i++) selfDot += aDecoded[i] * aDecoded[i];
    expect(selfDot).toBeCloseTo(1, 5);

    const dot = (x, y) => x.reduce((sum, v, i) => sum + v * y[i], 0);
    expect(dot(aDecoded, aDecoded)).toBeGreaterThan(dot(aDecoded, bDecoded));
    expect(dot(bDecoded, bDecoded)).toBeGreaterThan(dot(bDecoded, aDecoded));
  });
});

describe('Might/Power verification', () => {
  it('promotes a close visual runner-up whose printed stats match the frame', () => {
    const hashDB = buildHashDB([
      { id: 'a', kind: 'a', gValue: 0.125 }, // 1.000 visual
      { id: 'b', kind: 'b', gValue: 0.1 }, // 0.975 visual
      { id: 'c', kind: 'c', gValue: 0.075 } // 0.950 visual
    ]);
    const cards = hashDB.entries.map(e => ({ id: e.id, name: e.id }));
    const cardDB = { cards };
    const query = makeQuery();

    const match = matchCardFrame(hashDB, query, cardDB);
    expect(match.best.card.id).toBe('a');
    expect(match.topCandidates.map(c => c.card.id)).toEqual(['a', 'b', 'c']);
    expect(match.allCandidates).toHaveLength(3);
    expect(match.best.confidence - match.second.confidence).toBeCloseTo(0.025, 3);

    const probe = paddedProbe('b');
    expect(probe).toBeTruthy();
    const verified = rerankWithStats(match, probe);

    expect(verified.best.card.id).toBe('b');
    expect(verified.topCandidates[0].card.id).toBe('b');
    expect(verified.topCandidates[0].baseConfidence).toBeCloseTo(
      match.allCandidates[1].confidence,
      5
    );
    expect(verified.topCandidates[0].statSimilarity).toBeGreaterThan(0.9);
    expect(verified.topCandidates[1].statSimilarity).toBeLessThan(0.8);
    // The visually strongest candidate is pulled down when its stats do not fit.
    const visualBest = verified.topCandidates.find(c => c.card.id === 'a');
    expect(visualBest.confidence).toBeLessThan(verified.best.confidence);
    expect(visualBest.statSimilarity).toBeLessThan(0.8);
  });

  it('leaves the visual order alone when stats do not separate candidates', () => {
    const hashDB = buildHashDB([
      { id: 'a', kind: 'b', gValue: 0.125 },
      { id: 'b', kind: 'b', gValue: 0.1 }
    ]);
    const cardDB = { cards: hashDB.entries.map(e => ({ id: e.id, name: e.id })) };
    const match = matchCardFrame(hashDB, makeQuery(), cardDB);
    const verified = rerankWithStats(match, paddedProbe('b'));
    expect(verified.best.card.id).toBe('a');
    expect(verified.topCandidates.map(c => c.card.id)).toEqual(['a', 'b']);
    for (const c of verified.topCandidates) {
      expect(c.confidence).toBeCloseTo(c.baseConfidence, 6);
    }
  });

  it('ignores missing probes and stat-less entries', () => {
    const zeroHash = new Uint32Array(8);
    const hashDB = {
      entries: ['a', 'b'].map(id => ({
        id,
        domain: 'Fury',
        h: zeroHash,
        c: new Float32Array(48).fill(1),
        g: new Float32Array(64).fill(0.125)
      }))
    };
    const cardDB = { cards: hashDB.entries.map(e => ({ id: e.id, name: e.id })) };
    const match = matchCardFrame(hashDB, makeQuery(), cardDB);
    expect(rerankWithStats(match, null)).toBe(match);
    const verified = rerankWithStats(match, paddedProbe('b'));
    expect(verified.best.card.id).toBe('a');
    expect(verified.topCandidates.map(c => c.card.id)).toEqual(['a', 'b']);
  });
});
