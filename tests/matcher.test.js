import { describe, it, expect } from 'vitest';
import {
  DOMAINS,
  FACT_NONE,
  STAT_FEATURES,
  STAT_PATCH,
  getCardDomains,
  cardFactValue,
  cardMatchesFacts,
  filterCardsByFacts,
  bestVisualMatch,
  rankCardsWithinFacts,
  packStatPatch,
  decodeStatPatch,
  computeStatProbe,
  readFactsFromProbe
} from '../src/matcher.js';

const STAT_INFO = { ...STAT_PATCH };

function rawPatch(kind) {
  // Synthetic corner art: a centre block (a), left half (b), top half (c) and
  // a diagonal band (d). Each has a distinct edge layout after feature filters.
  const { mw, mh, pw, ph } = STAT_PATCH;
  const make = (w, h) => {
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let dark;
        if (kind === 'a') {
          dark = x >= w * 0.3 && x < w * 0.7 && y >= h * 0.3 && y < h * 0.7;
        } else if (kind === 'b') {
          dark = x < w * 0.5;
        } else if (kind === 'c') {
          dark = y < h * 0.5;
        } else {
          dark = Math.abs(x / (w - 1) - y / (h - 1)) < 0.22;
        }
        const v = dark ? 35 : 225;
        const i = (y * w + x) * 4;
        rgba[i] = v;
        rgba[i + 1] = v;
        rgba[i + 2] = v;
        rgba[i + 3] = 255;
      }
    }
    return rgba;
  };
  return { might: make(mw, mh), power: make(pw, ph) };
}

function packedCardStats(kind) {
  const { mw, mh, pw, ph } = STAT_PATCH;
  const raw = rawPatch(kind);
  return {
    statM: decodeStatPatch(packStatPatch(raw.might, mw, mh, STAT_FEATURES.might), mw, mh),
    statP: decodeStatPatch(packStatPatch(raw.power, pw, ph, STAT_FEATURES.power), pw, ph)
  };
}

// Build a padded probe whose content is shifted inside the slack area and
// whose padding repeats the patch edges (matching the reference clamp).
function paddedProbe(kind, shiftX = 1, shiftY = 1) {
  const { mw, mh, pw, ph, pad } = STAT_PATCH;
  const raw = rawPatch(kind);
  const build = (src, w, h) => {
    const outW = w + pad * 2;
    const outH = h + pad * 2;
    const rgba = new Uint8Array(outW * outH * 4);
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const sx = Math.max(0, Math.min(w - 1, x - pad - shiftX));
        const sy = Math.max(0, Math.min(h - 1, y - pad - shiftY));
        const si = (sy * w + sx) * 4;
        const di = (y * outW + x) * 4;
        rgba[di] = src[si];
        rgba[di + 1] = src[si + 1];
        rgba[di + 2] = src[si + 2];
        rgba[di + 3] = 255;
      }
    }
    return { rgba, width: outW, height: outH };
  };
  return computeStatProbe(STAT_INFO, {
    might: build(raw.might, mw, mh),
    power: build(raw.power, pw, ph)
  });
}

function uniformProbe(value = 128) {
  const { mw, mh, pw, ph, pad } = STAT_PATCH;
  const build = (w, h) => {
    const outW = w + pad * 2;
    const outH = h + pad * 2;
    const rgba = new Uint8Array(outW * outH * 4);
    for (let i = 0; i < outW * outH; i++) {
      rgba[i * 4] = value;
      rgba[i * 4 + 1] = value;
      rgba[i * 4 + 2] = value;
      rgba[i * 4 + 3] = 255;
    }
    return { rgba, width: outW, height: outH };
  };
  return computeStatProbe(STAT_INFO, {
    might: build(mw, mh),
    power: build(pw, ph)
  });
}

describe('stat-patch descriptors', () => {
  it('packs, decodes and keeps distinct patterns separate', () => {
    const { mw, mh, pw, ph } = STAT_PATCH;
    const a = rawPatch('a');
    const b = rawPatch('b');
    const aMight = packStatPatch(a.might, mw, mh, STAT_FEATURES.might);
    const bMight = packStatPatch(b.might, mw, mh, STAT_FEATURES.might);
    expect(aMight).not.toBe(bMight);

    const aDecoded = decodeStatPatch(aMight, mw, mh);
    const bDecoded = decodeStatPatch(bMight, mw, mh);
    expect(aDecoded).toHaveLength(mw * mh);
    let selfDot = 0;
    for (let i = 0; i < aDecoded.length; i++) selfDot += aDecoded[i] * aDecoded[i];
    expect(selfDot).toBeCloseTo(1, 5);

    const dot = (x, y) => x.reduce((sum, v, i) => sum + v * y[i], 0);
    expect(dot(aDecoded, aDecoded)).toBeGreaterThan(dot(aDecoded, bDecoded));

    // Gradient (Might) and high-pass (Power) both produce usable descriptors.
    const aPower = decodeStatPatch(
      packStatPatch(a.power, pw, ph, STAT_FEATURES.power),
      pw,
      ph
    );
    const bPower = decodeStatPatch(
      packStatPatch(b.power, pw, ph, STAT_FEATURES.power),
      pw,
      ph
    );
    expect(dot(aPower, aPower)).toBeGreaterThan(dot(aPower, bPower));
  });

  it('returns null probes when captures are missing or malformed', () => {
    expect(computeStatProbe(STAT_INFO, null)).toBeNull();
    const { mw, mh } = STAT_PATCH;
    const raw = rawPatch('a');
    expect(
      computeStatProbe(STAT_INFO, {
        might: { rgba: raw.might, width: mw, height: mh },
        power: null
      })
    ).toBeNull();
    expect(computeStatProbe(STAT_INFO, { might: {}, power: {} })).toBeNull();
  });
});

describe('reading Power and Might from a probe', () => {
  const cards = [
    { id: 'one', name: 'One', energy: 1, might: 4 },
    { id: 'two', name: 'Two', energy: 2, might: 5 },
    { id: 'three', name: 'Three', energy: 3, might: 6 },
    { id: 'none', name: 'None', energy: null, might: null }
  ];
  const kinds = { one: 'a', two: 'b', three: 'c', none: 'd' };
  const entries = cards.map(c => ({ id: c.id, ...packedCardStats(kinds[c.id]) }));
  const cardDB = { cards, byId: new Map(cards.map(c => [c.id, c])) };

  it('reads the matching printed values from the domain exemplar pool', () => {
    for (const [kind, power, might] of [
      ['a', 1, 4],
      ['b', 2, 5],
      ['c', 3, 6]
    ]) {
      const read = readFactsFromProbe(paddedProbe(kind), entries, cardDB);
      expect(read.power, `power for ${kind}`).not.toBeNull();
      expect(read.might, `might for ${kind}`).not.toBeNull();
      expect(read.power.value).toBe(power);
      expect(read.might.value).toBe(might);
      expect(read.power.score).toBeGreaterThan(0.9);
      expect(read.might.score).toBeGreaterThan(0.9);
    }
  });

  it('reads FACT_NONE for stat-less cards instead of misreading a digit', () => {
    const read = readFactsFromProbe(paddedProbe('d'), entries, cardDB);
    expect(read.power?.value).toBe(FACT_NONE);
    expect(read.might?.value).toBe(FACT_NONE);
  });

  it('leaves weak or ambiguous reads unset', () => {
    const weak = readFactsFromProbe(uniformProbe(), entries, cardDB);
    expect(weak.power).toBeNull();
    expect(weak.might).toBeNull();

    const tied = [
      { id: 'x', energy: 3, might: 2 },
      { id: 'y', energy: 4, might: 2 }
    ];
    const tiedEntries = tied.map(c => ({
      id: c.id,
      ...packedCardStats('a')
    }));
    const tiedDB = { cards: tied, byId: new Map(tied.map(c => [c.id, c])) };
    const ambiguous = readFactsFromProbe(paddedProbe('a'), tiedEntries, tiedDB);
    expect(ambiguous.power).toBeNull();
    expect(ambiguous.might?.value).toBe(2);

    expect(readFactsFromProbe(null, entries, cardDB)).toEqual({ power: null, might: null });
    expect(readFactsFromProbe(paddedProbe('a'), [], cardDB)).toEqual({
      power: null,
      might: null
    });
  });
});

describe('fact buckets', () => {
  const cards = [
    { id: 'mind-5-5', energy: 5, might: 5, domains: ['Mind'], domain: 'Mind' },
    { id: 'mind-5-4', energy: 5, might: 4, domains: ['Mind'], domain: 'Mind' },
    { id: 'dual', energy: 5, might: 5, domains: ['Mind', 'Chaos'], domain: 'Mind' },
    { id: 'fury', energy: 5, might: 5, domains: ['Fury'], domain: 'Fury' },
    { id: 'unknown', energy: 5, might: 5, domains: [] },
    { id: 'spell', energy: 2, might: null, domains: ['Mind'], domain: 'Mind' }
  ];

  it('normalizes card domains and stat values', () => {
    expect(DOMAINS).toEqual(['Calm', 'Fury', 'Body', 'Chaos', 'Mind', 'Order', 'Colorless']);
    expect(getCardDomains(cards[0])).toEqual(['Mind']);
    expect(getCardDomains({ domain: 'Order' })).toEqual(['Order']);
    expect(getCardDomains({ domains: [], domain: 'rad' })).toEqual(['rad']);
    expect(getCardDomains({})).toEqual([]);
    expect(cardFactValue(cards[0], 'power')).toBe(5);
    expect(cardFactValue(cards[0], 'might')).toBe(5);
    expect(cardFactValue(cards[5], 'might')).toBe(FACT_NONE);
  });

  it('requires domain, Power and Might to match and keeps dual/unknown cards reachable', () => {
    const ids = facts => filterCardsByFacts(cards, facts).map(c => c.id);
    expect(ids({ domain: 'Mind', power: 5, might: 5 })).toEqual([
      'mind-5-5',
      'dual',
      'unknown'
    ]);
    expect(ids({ domain: 'Chaos', power: 5, might: 5 })).toEqual(['dual', 'unknown']);
    expect(ids({ domain: 'Mind', power: 5, might: 4 })).toEqual(['mind-5-4']);
    expect(ids({ domain: 'Mind', might: FACT_NONE })).toEqual(['spell']);
    // null facts are wildcards
    expect(ids({ domain: 'Mind' })).toHaveLength(5);
    expect(cardMatchesFacts(cards[3], { domain: 'Mind' })).toBe(false);
    expect(cardMatchesFacts(cards[4], { domain: 'Calm' })).toBe(true);
  });

  it('ranks visually only inside the fact bucket', () => {
    const zeroHash = new Uint32Array(8);
    const flatColor = new Float32Array(48).fill(1);
    const bucketCards = [
      { ...cards[0], id: 'a' },
      { ...cards[0], id: 'b' },
      { ...cards[3], id: 'outside' },
      { ...cards[4], id: 'u' }
    ];
    const gFor = value => new Float32Array(64).fill(value);
    const entries = [
      { id: 'a', h: zeroHash, c: flatColor, g: gFor(0.075) },
      { id: 'b', h: zeroHash, c: flatColor, g: gFor(0.1) },
      { id: 'outside', h: zeroHash, c: flatColor, g: gFor(0.125) },
      { id: 'u', h: zeroHash, c: flatColor, g: gFor(0.09) }
    ];
    const hashDB = { entries, byId: new Map(entries.map(e => [e.id, e])) };
    const descriptor = {
      h: zeroHash,
      c: flatColor,
      g: gFor(0.125)
    };

    expect(bestVisualMatch(hashDB, descriptor).entry.id).toBe('outside');

    const bucket = filterCardsByFacts(bucketCards, { domain: 'Mind', power: 5, might: 5 });
    const ranked = rankCardsWithinFacts(hashDB, descriptor, bucket);
    expect(ranked.map(r => r.card.id)).toEqual(['b', 'u', 'a']);
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i - 1].confidence).toBeGreaterThanOrEqual(ranked[i].confidence);
    }
    expect(ranked.some(r => r.card.id === 'outside')).toBe(false);
    expect(rankCardsWithinFacts(hashDB, descriptor, [])).toEqual([]);
    expect(bestVisualMatch({ entries: [] }, descriptor)).toBeNull();
  });

  it('returns an empty bucket when no card satisfies the facts', () => {
    expect(filterCardsByFacts(cards, { domain: 'Order', power: 12, might: 12 })).toEqual([]);
  });
});
