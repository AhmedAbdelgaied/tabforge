let _db;
export const db = () => (_db ??= new Promise((res, rej) => {
  const r = indexedDB.open('tabforge', 1);
  r.onupgradeneeded = () => {
    const d = r.result;
    const h = d.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
    h.createIndex('start', 'start'); h.createIndex('host', 'host'); h.createIndex('category', 'category');
    d.createObjectStore('snapshots', { keyPath: 'id' }).createIndex('at', 'at');
    d.createObjectStore('thumbs', { keyPath: 'key' }).createIndex('at', 'at');
    d.createObjectStore('library', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
    d.createObjectStore('kv', { keyPath: 'key' });
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
}));
const wrap = (rq) => new Promise((res, rej) => { rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
const store = async (n, m = 'readonly') => (await db()).transaction(n, m).objectStore(n);
export const put = async (n, v) => wrap((await store(n, 'readwrite')).put(v));
export const add = async (n, v) => wrap((await store(n, 'readwrite')).add(v));
export const get = async (n, k) => wrap((await store(n)).get(k));
export const del = async (n, k) => wrap((await store(n, 'readwrite')).delete(k));
export const all = async (n) => wrap((await store(n)).getAll());
export const count = async (n) => wrap((await store(n)).count());
export const clear = async (n) => wrap((await store(n, 'readwrite')).clear());
export async function scan(n, { index, dir = 'prev', range = null, filter = null, limit = Infinity, offset = 0 } = {}) {
  const st = await store(n); const src = index ? st.index(index) : st;
  return new Promise((res, rej) => {
    const out = []; let skipped = 0; const rq = src.openCursor(range, dir);
    rq.onsuccess = () => {
      const c = rq.result; if (!c || out.length >= limit) return res(out);
      if (!filter || filter(c.value)) { if (skipped < offset) skipped++; else out.push(c.value); }
      c.continue();
    };
    rq.onerror = () => rej(rq.error);
  });
}
export async function removeWhere(n, { index, range = null, filter = null } = {}) {
  const st = await store(n, 'readwrite'); const src = index ? st.index(index) : st;
  return new Promise((res, rej) => {
    let k = 0; const rq = src.openCursor(range);
    rq.onsuccess = () => { const c = rq.result; if (!c) return res(k); if (!filter || filter(c.value)) { c.delete(); k++; } c.continue(); };
    rq.onerror = () => rej(rq.error);
  });
}
export async function removeKeys(n, keys) { const st = await store(n, 'readwrite'); keys.forEach((k) => st.delete(k)); return new Promise((r) => { st.transaction.oncomplete = r; }); }
