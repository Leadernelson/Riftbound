// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { installIndexHtml, installDialogPolyfill } from './helpers/dom.js';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');
const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];
const click = el => {
  if (!el) throw new Error('click: element missing');
  el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(fn, label, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const value = fn();
      if (value) return value;
    } catch {
      // keep polling
    }
    await sleep(20);
  }
  throw new Error(`waitFor timeout: ${label}`);
}

beforeAll(async () => {
  installIndexHtml();
  installDialogPolyfill();
  window.localStorage.clear();
  window.confirm = () => true;
  window.prompt = () => '';

  vi.stubGlobal('fetch', async url => {
    const value = String(url);
    let file = null;
    if (value.endsWith('data/cards.json')) file = path.join(DATA_DIR, 'cards.json');
    else if (value.endsWith('data/banned.json')) file = path.join(DATA_DIR, 'banned.json');
    else if (value.endsWith('data/card-hashes.json'))
      file = path.join(DATA_DIR, 'card-hashes.json');
    if (!file) return { ok: false, status: 404, statusText: 'Not Found', json: async () => null };
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => JSON.parse(fs.readFileSync(file, 'utf8'))
    };
  });

  await import('../src/main.js');
  await waitFor(() => {
    const text = $('#scan-status').textContent;
    return text && !text.startsWith('Loading');
  }, 'init complete');
});

describe('scanner setup UI', () => {
  it('uses a named domain selector with no All pill and requires a choice', () => {
    const pills = $$('#domain-pills .pill');
    expect(pills.map(p => p.dataset.domain)).toEqual([
      'Calm',
      'Fury',
      'Body',
      'Chaos',
      'Mind',
      'Order',
      'Colorless'
    ]);
    expect(pills.some(p => p.textContent.trim() === 'All')).toBe(false);
    expect(pills.every(p => p.getAttribute('aria-pressed') === 'false')).toBe(true);
    expect($('#btn-scan').disabled).toBe(true);
    expect($('#propositions')).toBeNull();
    expect($('#btn-props-none')).toBeNull();
    expect($('#review-panel').classList.contains('hidden')).toBe(true);
    expect($('#scan-status').textContent).toContain('Camera unavailable');
  });

  it('persists an explicit domain choice and enables scanning', () => {
    click($('#domain-pills [data-domain="Order"]'));
    expect($('#domain-pills [data-domain="Order"]').getAttribute('aria-pressed')).toBe('true');
    expect($('#domain-pills [data-domain="Order"]').classList.contains('active')).toBe(true);
    expect(
      $$('#domain-pills .pill')
        .filter(p => p.dataset.domain !== 'Order')
        .every(p => p.getAttribute('aria-pressed') === 'false')
    ).toBe(true);
    expect(window.localStorage.getItem('riftbound-domain')).toBe('Order');
    expect($('#btn-scan').disabled).toBe(false);
    expect($('#scan-status').textContent).toContain('Camera unavailable');
  });

  it('builds editable Power and Might fact chips', () => {
    for (const [sel, label] of [
      ['#power-chips', 'Power'],
      ['#might-chips', 'Might']
    ]) {
      const chips = $$(`${sel} .fact-chip`);
      expect(chips).toHaveLength(15);
      expect(chips[0].dataset.value).toBe('any');
      expect(chips[0].textContent).toBe('Any');
      expect(chips[1].dataset.value).toBe('0');
      expect(chips[6].dataset.value).toBe('5');
      expect(chips[13].dataset.value).toBe('12');
      expect(chips[14].dataset.value).toBe('none');
      expect(chips[14].textContent).toBe('–');
      expect(chips[6].getAttribute('aria-label')).toBe(`${label} 5`);
      expect(chips[14].getAttribute('aria-label')).toBe(`${label} None`);
      expect(chips.every(c => c.getAttribute('aria-pressed') === 'false')).toBe(true);
    }
  });

  it('keeps manual entry available', () => {
    click($('#btn-manual'));
    expect($('#manual-dialog').hasAttribute('open')).toBe(true);
    click($('#btn-manual-cancel'));
    expect($('#manual-dialog').hasAttribute('open')).toBe(false);
  });
});
