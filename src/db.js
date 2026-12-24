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
    existingReq.onsuccess = () => {
      const existing = existingReq.result;
      if (existing) {
        existing.count = (existing.count || 1) + 1;
        store.put(existing);
      } else {
        store.add({ id: card.id, ...card, count: 1 });
      }
      // also keep local array in sync
      const local = collection.find(c => c.id === card.id);
      if (local) local.count = (local.count || 1) + 1;
      else collection.push({ ...card, count: 1 });
      resolve();
    };
    existingReq.onerror = () => reject(existingReq.error);
  });
}

export async function removeCardFromCollection(collection, cardId) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(cardId);
    req.onsuccess = () => {
      const i = collection.findIndex(c => c.id === cardId);
      if (i >= 0) collection.splice(i, 1);
      resolve();
    };
    req.onerror = () => reject(req.error);
  });
}

export async function clearCollection(collection) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.clear();
    req.onsuccess = () => { collection.length = 0; resolve(); };
    req.onerror = () => reject(req.error);
  });
}
