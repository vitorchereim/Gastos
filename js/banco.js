// Armazenamento local (IndexedDB): cópia criptografada dos dados, chave lembrada e metadados de sincronização.
const NOME = 'gastos-pwa', LOJA = 'kv';
let _db = null;

function abrir() {
  if (_db) return _db;
  _db = new Promise((ok, erro) => {
    const r = indexedDB.open(NOME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(LOJA);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => erro(r.error);
  });
  return _db;
}
async function tx(modo, fn) {
  const db = await abrir();
  return new Promise((ok, erro) => {
    const t = db.transaction(LOJA, modo), req = fn(t.objectStore(LOJA));
    t.oncomplete = () => ok(req.result);
    t.onerror = t.onabort = () => erro(t.error);
  });
}
export const get = k => tx('readonly', s => s.get(k));
export const set = (k, v) => tx('readwrite', s => s.put(v, k));
export const del = k => tx('readwrite', s => s.delete(k));
export const limpar = () => tx('readwrite', s => s.clear());
