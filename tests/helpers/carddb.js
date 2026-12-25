import fs from 'node:fs';
import path from 'node:path';
import { buildIndex } from '../../src/cards.js';

const DATA_DIR = path.resolve(process.cwd(), 'public', 'data');

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
}

export function createTestCardDB() {
  return buildIndex(readJson('cards.json'), readJson('banned.json'));
}

export function normalizeName(name) {
  return (name || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function cardByName(cardDB, name) {
  const key = normalizeName(name);
  const card = cardDB.cards.find(c => normalizeName(c.name) === key);
  if (!card) throw new Error(`Card not found: ${name}`);
  return card;
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
