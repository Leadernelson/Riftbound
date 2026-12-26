// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { describe, it, expect, beforeAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import * as db from '../src/db.js';
import { installIndexHtml, installDialogPolyfill } from './helpers/dom.js';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const EXAMPLE_PATH = path.resolve(process.cwd(), 'example RAD SP4.png');
const HAS_EXAMPLE = fs.existsSync(EXAMPLE_PATH);
const practiceDescribe = HAS_EXAMPLE ? describe : describe.skip;

const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const click = el => {
  if (!el) throw new Error('click: element missing');
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {
      // keep polling
    }
    await sleep(20);
  }
  throw new Error(`waitFor timeout: ${label}`);
}

function installFakeCanvas() {
  const proto = window.HTMLCanvasElement.prototype;
  const ensureBuffer = canvas => {
    const w = canvas.width || 0;
    const h = canvas.height || 0;
    if (!canvas.__buf || canvas.__bufW !== w || canvas.__bufH !== h) {
      canvas.__buf = new Uint8ClampedArray(w * h * 4);
      canvas.__bufW = w;
      canvas.__bufH = h;
    }
    return canvas.__buf;
  };
  Object.defineProperty(proto, 'getContext', {
    configurable: true,
    writable: true,
    value(kind) {
      if (kind !== '2d') return null;
      const canvas = this;
      return {
        canvas,
        drawImage(source, ...args) {
          let sx;
          let sy;
          let sw;
          let sh;
          let dx;
          let dy;
          let dw;
          let dh;
          const isVideo = source instanceof window.HTMLVideoElement;
          const srcW = isVideo ? source.videoWidth : source.width;
          const srcH = isVideo ? source.videoHeight : source.height;
          const src = isVideo ? source.__frame : source.__buf;
          if (!src || !srcW || !srcH) return;
          if (args.length === 4) {
            [dx, dy, dw, dh] = args;
            sx = 0;
            sy = 0;
            sw = srcW;
            sh = srcH;
          } else {
            [sx, sy, sw, sh, dx, dy, dw, dh] = args;
          }
          const dst = ensureBuffer(canvas);
          const dstW = canvas.width;
          const dstH = canvas.height;
          for (let y = 0; y < dh; y++) {
            const ty = Math.round(dy) + y;
            if (ty < 0 || ty >= dstH) continue;
            const fy = Math.max(
              0,
              Math.min(srcH - 1, sy + ((y + 0.5) * sh) / dh - 0.5)
            );
            const y0 = Math.floor(fy);
            const y1 = Math.min(srcH - 1, y0 + 1);
            const wy = fy - y0;
            for (let x = 0; x < dw; x++) {
              const tx = Math.round(dx) + x;
              if (tx < 0 || tx >= dstW) continue;
              const fx = Math.max(
                0,
                Math.min(srcW - 1, sx + ((x + 0.5) * sw) / dw - 0.5)
              );
              const x0 = Math.floor(fx);
              const x1 = Math.min(srcW - 1, x0 + 1);
              const wx = fx - x0;
              const i00 = (y0 * srcW + x0) * 4;
              const i10 = (y0 * srcW + x1) * 4;
              const i01 = (y1 * srcW + x0) * 4;
              const i11 = (y1 * srcW + x1) * 4;
              const o = (ty * dstW + tx) * 4;
              for (let c = 0; c < 4; c++) {
                const top = src[i00 + c] * (1 - wx) + src[i10 + c] * wx;
                const bot = src[i01 + c] * (1 - wx) + src[i11 + c] * wx;
                dst[o + c] = top * (1 - wy) + bot * wy;
              }
            }
          }
        },
        getImageData(x, y, w, h) {
          const src = ensureBuffer(canvas);
          const out = new Uint8ClampedArray(w * h * 4);
          for (let row = 0; row < h; row++) {
            const from = ((Math.round(y) + row) * canvas.width + Math.round(x)) * 4;
            out.set(src.subarray(from, from + w * 4), row * w * 4);
          }
          return { data: out, width: w, height: h };
        }
      };
    }
  });
}

function installFakeCamera(frame, width, height) {
  const video = $('#scanner-video');
  const rect = {
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON() {
      return this;
    }
  };
  $('#viewfinder').getBoundingClientRect = () => rect;
  $('#card-frame').getBoundingClientRect = () => rect;
  Object.defineProperties(video, {
    videoWidth: { configurable: true, value: width },
    videoHeight: { configurable: true, value: height },
    readyState: { configurable: true, value: 4 },
    paused: { configurable: true, get: () => false }
  });
  Object.defineProperty(video, 'play', {
    configurable: true,
    value: () => Promise.resolve()
  });
  video.__frame = frame;

  let trackStopped = false;
  const track = {
    get readyState() {
      return trackStopped ? 'ended' : 'live';
    },
    getCapabilities: () => ({ focusMode: ['continuous'] }),
    applyConstraints: async () => {},
    addEventListener: () => {},
    stop: () => {
      trackStopped = true;
    }
  };
  const stream = {
    get active() {
      return !trackStopped;
    },
    getTracks: () => [track],
    getVideoTracks: () => [track]
  };
  Object.defineProperty(window.navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => stream }
  });
}

practiceDescribe('scanner practice flow (example RAD SP4.png)', () => {
  beforeAll(async () => {
    installIndexHtml();
    installDialogPolyfill();
    window.localStorage.clear();
    window.localStorage.setItem('riftbound-domain', 'Mind');
    window.confirm = () => true;
    window.prompt = () => '';

    vi.stubGlobal('fetch', async url => {
      const value = String(url);
      let file = null;
      if (value.endsWith('data/cards.json')) file = path.join(DATA_DIR, 'cards.json');
      else if (value.endsWith('data/banned.json')) file = path.join(DATA_DIR, 'banned.json');
      else if (value.endsWith('data/card-hashes.json'))
        file = path.join(DATA_DIR, 'card-hashes.json');
      if (!file) {
        return { ok: false, status: 404, statusText: 'Not Found', json: async () => null };
      }
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => JSON.parse(fs.readFileSync(file, 'utf8'))
      };
    });

    const { data, info } = await sharp(EXAMPLE_PATH)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const frame = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);

    installFakeCanvas();
    installFakeCamera(frame, info.width, info.height);

    await import('../src/main.js');
    await waitFor(
      () => $('#scan-status').textContent.includes('Fit the whole card'),
      'camera ready'
    );
    await waitFor(async () => (await db.getCollection()).length === 0, 'empty collection');
  });

  it('remembers the chosen domain and enables Scan card', () => {
    expect($('#domain-pills [data-domain="Mind"]').getAttribute('aria-pressed')).toBe('true');
    expect($('#btn-scan').disabled).toBe(false);
    expect($('#review-panel').classList.contains('hidden')).toBe(true);
  });

  it('captures once, auto-reads Power/Might, and ranks only the fact bucket', async () => {
    click($('#btn-scan'));
    await waitFor(
      () => !$('#review-panel').classList.contains('hidden'),
      'review panel visible'
    );

    expect($('#review-overlay').classList.contains('hidden')).toBe(false);
    expect($('#btn-scan').classList.contains('hidden')).toBe(true);
    expect($('#btn-rescan').classList.contains('hidden')).toBe(false);

    expect($('#power-chips .fact-chip.active')?.dataset.value).toBe('5');
    expect($('#might-chips .fact-chip.active')?.dataset.value).toBe('5');
    expect($('#scan-status').textContent).toContain('Mind · Power 5 · Might 5');

    expect($('#suggestions-count').textContent).toBe('9 cards');
    const cards = $$('#suggestion-list .suggestion-card');
    expect(cards).toHaveLength(9);
    expect(cards[0].dataset.cardId).toBe('rad-sp4-005');
    expect(cards[0].classList.contains('best')).toBe(true);
    expect(cards[0].textContent).toContain("Kai'Sa, Rebel");
    expect(cards[0].textContent).toContain('Best match');
    expect(cards[0].textContent).toContain('Mind');
    expect(cards[0].textContent).toContain('Power 5');
    expect(cards[0].textContent).toContain('Might 5');

    // Editing Power re-buckets immediately; zero-match buckets stay explicit.
    click($('#power-chips .fact-chip[data-value="4"]'));
    expect($('#power-chips .fact-chip.active')?.dataset.value).toBe('4');
    expect($('#suggestions-count').textContent).toBe('0 cards');
    expect($('#suggestion-list').textContent).toContain('No cards match these facts');
    expect($('#scan-status').textContent).toContain('Mind · Power 4 · Might 5');

    click($('#power-chips .fact-chip[data-value="any"]'));
    expect($('#suggestions-count').textContent).toBe('13 cards');
    expect($$('#suggestion-list .suggestion-card')).toHaveLength(13);
    expect($('#scan-status').textContent).toContain('Mind · Any Power · Might 5');

    click($('#power-chips .fact-chip[data-value="5"]'));
    expect($('#suggestions-count').textContent).toBe('9 cards');

    // Switching domain while reviewing reranks against the new fact bucket.
    click($('#domain-pills [data-domain="Fury"]'));
    expect(window.localStorage.getItem('riftbound-domain')).toBe('Fury');
    expect($('#suggestions-count').textContent).toBe('17 cards');
    expect($('#scan-status').textContent).toContain('Fury · Power 5 · Might 5');

    click($('#domain-pills [data-domain="Mind"]'));
    expect(window.localStorage.getItem('riftbound-domain')).toBe('Mind');
    expect($('#suggestions-count').textContent).toBe('9 cards');
    expect($('#suggestion-list .suggestion-card')?.dataset.cardId).toBe('rad-sp4-005');
  });

  it('adds only on tap, supports Undo, and resets facts for the next capture', async () => {
    // Leave Power on Any to prove the next capture starts from fresh auto-reads.
    click($('#power-chips .fact-chip[data-value="any"]'));
    click($('#suggestion-list .suggestion-card[data-card-id="rad-sp4-005"]'));

    await waitFor(async () => {
      const coll = await db.getCollection();
      return coll.find(c => c.id === 'rad-sp4-005')?.count === 1;
    }, 'card added to collection');
    await waitFor(
      () => $('#review-panel').classList.contains('hidden'),
      'returned to live camera'
    );
    await waitFor(() => $('#last-scan .scan-result.ok'), 'add result shown');

    expect($('#last-scan').textContent).toContain("Kai'Sa, Rebel");
    expect($('#last-scan').textContent).toContain('Added to collection');
    expect($('#btn-undo-add')).toBeTruthy();
    expect($('#scan-status').textContent).toContain('Added');
    expect($('#suggestion-list').innerHTML).toBe('');
    expect($('#btn-scan').classList.contains('hidden')).toBe(false);
    expect($('#btn-rescan').classList.contains('hidden')).toBe(true);
    expect(window.localStorage.getItem('riftbound-domain')).toBe('Mind');

    click($('#btn-undo-add'));
    await waitFor(async () => (await db.getCollection()).length === 0, 'undo removed card');
    await waitFor(() => $('#last-scan').innerHTML === '', 'add result cleared');
    expect($('#scan-status').textContent).toContain('Removed one');

    // Next capture re-runs auto-read instead of keeping the manual Power=Any.
    click($('#btn-scan'));
    await waitFor(
      () => !$('#review-panel').classList.contains('hidden'),
      'second review visible'
    );
    expect($('#power-chips .fact-chip.active')?.dataset.value).toBe('5');
    expect($('#might-chips .fact-chip.active')?.dataset.value).toBe('5');
    expect($('#suggestion-list .suggestion-card')?.dataset.cardId).toBe('rad-sp4-005');

    click($('#btn-rescan'));
    await waitFor(
      () => $('#review-panel').classList.contains('hidden'),
      'retake returns to live'
    );
    expect($('#review-overlay').classList.contains('hidden')).toBe(true);
    expect($('#btn-scan').classList.contains('hidden')).toBe(false);
    expect($('#btn-rescan').classList.contains('hidden')).toBe(true);
    expect($('#scan-status').textContent).toContain('Fit the whole card');
  });
});
