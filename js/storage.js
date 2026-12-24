// Keeps the current model in this browser (IndexedDB), so a refresh does not lose work.
const open = () => new Promise((res, rej) => {
  const r = indexedDB.open('grampa-3d', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('state'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = async (mode, fn) => { const db = await open(); try { return await new Promise((res, rej) => { const t = db.transaction('state', mode), q = fn(t.objectStore('state')); t.oncomplete = () => res(q.result); t.onerror = t.onabort = () => rej(t.error); }); } finally { db.close(); } };
let timer;
export function saveState(doc) { clearTimeout(timer); timer = setTimeout(() => tx('readwrite', (s) => s.put(doc, 'doc')).catch((e) => console.warn('Could not save to this browser:', e)), 400); }
export const loadState = () => tx('readonly', (s) => s.get('doc')).catch(() => null);
