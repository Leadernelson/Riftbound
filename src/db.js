const DB_NAME = 'RiftboundCollection';
const STORE_NAME = 'collection';
const DECKS_STORE = 'decks';
const DB_VERSION = 2;

let dbPromise = null;

function getDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('set', 'set', { unique: false });
        }
        if (!db.objectStoreNames.contains(DECKS_STORE)) {
          db.createObjectStore(DECKS_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

export async function openCollectionDB() {
  await getDB();
}

export async function getCollection() {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function addCardToCollection(collection, card) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const existingReq = store.get(card.id);
    let updatedCount = 1;
    existingReq.onsuccess = () => {
      const existing = existingReq.result;
      if (existing) {
        updatedCount = (existing.count || 1) + 1;
        existing.count = updatedCount;
        store.put(existing);
      } else {
        store.add({ ...card, id: card.id, count: 1 });
      }
    };
    tx.oncomplete = () => {
      const local = collection.find(c => c.id === card.id);
      if (local) local.count = updatedCount;
      else collection.push({ ...card, count: 1 });
      resolve();
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function removeCardFromCollection(collection, cardId) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const existingReq = store.get(cardId);
    let nextCount = 0;
    existingReq.onsuccess = () => {
      const existing = existingReq.result;
      if (existing && (existing.count || 1) > 1) {
        nextCount = existing.count - 1;
        existing.count = nextCount;
        store.put(existing);
      } else {
        nextCount = 0;
        store.delete(cardId);
      }
    };
    tx.oncomplete = () => {
      const i = collection.findIndex(c => c.id === cardId);
      if (i >= 0) {
        if (nextCount > 0) collection[i].count = nextCount;
        else collection.splice(i, 1);
      }
      resolve();
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function clearCollection(collection) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.clear();
    tx.oncomplete = () => {
      collection.length = 0;
      resolve();
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function setCollectionCard(collection, card, count) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    if (count > 0) store.put({ ...card, id: card.id, count });
    else store.delete(card.id);
    tx.oncomplete = () => {
      const i = collection.findIndex(c => c.id === card.id);
      if (i >= 0) {
        if (count > 0) collection[i].count = count;
        else collection.splice(i, 1);
      } else if (count > 0) {
        collection.push({ ...card, count });
      }
      resolve();
    };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function writeCollectionEntries(entries, { replace = false } = {}) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    if (replace) store.clear();
    const normalized = (entries || []).map(e => ({
      ...e,
      id: e.id,
      count: Math.max(1, Math.floor(Number(e.count) || 1))
    }));

    if (replace) {
      for (const entry of normalized) store.put(entry);
    } else {
      const req = store.getAll();
      req.onsuccess = () => {
        const merged = new Map((req.result || []).map(e => [e.id, { ...e }]));
        for (const entry of normalized) {
          const existing = merged.get(entry.id);
          if (existing) existing.count = (existing.count || 1) + (entry.count || 1);
          else merged.set(entry.id, { ...entry });
        }
        for (const entry of merged.values()) store.put(entry);
      };
      req.onerror = () => {
        tx.abort();
      };
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function getDecks() {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DECKS_STORE, 'readonly');
    const store = tx.objectStore(DECKS_STORE);
    const req = store.getAll();
    req.onsuccess = () => {
      const rows = req.result || [];
      rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveDeck(deck) {
  const db = await getDB();
  const record = { ...deck, updatedAt: Date.now() };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DECKS_STORE, 'readwrite');
    const store = tx.objectStore(DECKS_STORE);
    store.put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

export async function deleteDeck(deckId) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DECKS_STORE, 'readwrite');
    const store = tx.objectStore(DECKS_STORE);
    store.delete(deckId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}
