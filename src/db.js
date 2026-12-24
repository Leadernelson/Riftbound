const DB_NAME = 'RiftboundCollection';
const STORE_NAME = 'collection';
const DB_VERSION = 1;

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
    tx.oncomplete = () => { collection.length = 0; resolve(); };
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}
