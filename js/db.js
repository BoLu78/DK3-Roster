// Archivio sul dispositivo (IndexedDB). I turni non escono mai dal telefono.
const NAME = 'dk3-roster';
const STORE = 'imports';
const CREW_STORE = 'crew';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      // equipaggi importati da NetLine (file JSON locale): solo su questo dispositivo
      if (!db.objectStoreNames.contains(CREW_STORE)) db.createObjectStore(CREW_STORE, { keyPath: 'key' });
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
const crewTx = (mode, fn) => tx([CREW_STORE], mode, (t, set) => fn(t.objectStore(CREW_STORE), set));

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

// ---- equipaggi da NetLine (record per tratta, chiave legKey) ----
export const allCrewLegs = () => crewTx('readonly', async (s, set) => set(await wrap(s.getAll())));
export const putCrewLegs = (list) => crewTx('readwrite', (s) => {
  for (const rec of list) s.put(rec);
});
export const clearCrewLegs = () => crewTx('readwrite', (s) => wrap(s.clear()));
export const replaceCrewLegs = (list) => crewTx('readwrite', (s) => {
  s.clear();
  for (const rec of list) s.put(rec);
});
