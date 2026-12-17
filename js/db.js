// Archivio sul dispositivo (IndexedDB). I turni non escono mai dal telefono.
const NAME = 'dk3-roster';
const STORE = 'imports';
const LEGACY_CREW_STORE = 'crew'; // equipaggi NetLine 1.22.0: rimosso in 1.22.1

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 3);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      // 1.22.1: elimina solo il vecchio archivio equipaggi importati;
      // turni e nomi manuali (impostazioni) non vengono toccati.
      if (db.objectStoreNames.contains(LEGACY_CREW_STORE)) db.deleteObjectStore(LEGACY_CREW_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(stores, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let result;
    Promise.resolve(fn(t, (v) => (result = v))).catch(reject);
    t.oncomplete = () => {
      db.close();
      resolve(result);
    };
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const wrap = (req) => new Promise((res, rej) => {
  req.onsuccess = () => res(req.result);
  req.onerror = () => rej(req.error);
});

const importsTx = (mode, fn) => tx([STORE], mode, (t, set) => fn(t.objectStore(STORE), set));

export const allImports = () => importsTx('readonly', async (s, set) => set(await wrap(s.getAll())));
export const addImport = (rec) => importsTx('readwrite', async (s, set) => set(await wrap(s.add(rec))));
export const putImport = (rec) => importsTx('readwrite', (s) => wrap(s.put(rec)));
export const deleteImport = (id) => importsTx('readwrite', (s) => wrap(s.delete(id)));
export const clearImports = () => importsTx('readwrite', (s) => wrap(s.clear()));
// Sostituzione atomica: cancellazione e inserimenti nella stessa transazione.
export const replaceImports = (list) => importsTx('readwrite', (s) => {
  s.clear();
  for (const rec of list) s.add(rec);
});

