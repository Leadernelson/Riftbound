import fs from 'node:fs';
import path from 'node:path';

const INDEX_PATH = path.resolve(process.cwd(), 'index.html');

export function installIndexHtml() {
  const html = fs.readFileSync(INDEX_PATH, 'utf8');
  const match = html.match(/<html[^>]*>([\s\S]*)<\/html>/i);
  document.documentElement.innerHTML = match ? match[1] : html;
}

export function installDialogPolyfill() {
  const proto = (window.HTMLDialogElement || window.HTMLElement).prototype;
  Object.defineProperty(proto, 'open', {
    configurable: true,
    get() {
      return this.hasAttribute('open');
    },
    set(value) {
      if (value) this.setAttribute('open', '');
      else this.removeAttribute('open');
    }
  });
  proto.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  proto.close = function close() {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new window.Event('close'));
  };
}
