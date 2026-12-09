// Persistência no IndexedDB do aparelho. Cada gravação do app é uma única transação (tudo ou nada).
// Registros e identidades ficam em blocos (32 por depósito, por hash da chave): uma importação de milhares de
// registros vira poucas dezenas de gravações, e salvar um registro reescreve só o bloco dele.
const NAME = "forja-mobile";
const STORES = ["rows", "ident", "meta"];
const BUCKETED = new Set(["rows", "ident"]);
const BUCKETS = 32;

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export function bucketOf(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return "b" + ((h >>> 0) % BUCKETS);
}

export class IdbAdapter {
  static async open() {
    const open = indexedDB.open(NAME, 1);
    open.onupgradeneeded = () => {
      for (const s of STORES) if (!open.result.objectStoreNames.contains(s)) open.result.createObjectStore(s);
    };
    const db = await req(open);
    db.onversionchange = () => db.close();
    return new IdbAdapter(db);
  }

  constructor(db) {
    this.db = db;
    this.mirror = { rows: new Map(), ident: new Map() };
  }

  async loadAll() {
    const tx = this.db.transaction(STORES, "readonly");
    const read = (s) => Promise.all([req(tx.objectStore(s).getAllKeys()), req(tx.objectStore(s).getAll())]);
    const [[rowKeys, rowVals], [identKeys, identVals], [metaKeys, metaVals]] = await Promise.all(STORES.map(read));
    const flat = (store, keys, vals) => {
      const out = [];
      keys.forEach((k, i) => { this.mirror[store].set(k, vals[i]); out.push(...Object.values(vals[i])); });
      return out;
    };
    return { rows: flat("rows", rowKeys, rowVals), ident: flat("ident", identKeys, identVals),
      meta: metaKeys.map((k, i) => ({ k, v: metaVals[i] })) };
  }

  commit(ops) {
    // Blocos alterados são cópias; o espelho em memória só muda depois que o navegador confirma a transação.
    const touched = { rows: new Map(), ident: new Map() };
    const meta = [];
    for (const op of ops) {
      if (!BUCKETED.has(op.store)) { meta.push(op); continue; }
      const b = bucketOf(op.key);
      let block = touched[op.store].get(b);
      if (!block) { block = { ...(this.mirror[op.store].get(b) || {}) }; touched[op.store].set(b, block); }
      if (op.value === undefined) delete block[op.key];
      else block[op.key] = op.value;
    }
    return new Promise((resolve, reject) => {
      let tx;
      try {
        tx = this.db.transaction(STORES, "readwrite");
        tx.oncomplete = () => {
          for (const s of BUCKETED) for (const [b, block] of touched[s]) {
            if (Object.keys(block).length) this.mirror[s].set(b, block); else this.mirror[s].delete(b);
          }
          resolve();
        };
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error("Gravação cancelada pelo navegador."));
        for (const s of BUCKETED) {
          const store = tx.objectStore(s);
          for (const [b, block] of touched[s]) {
            if (Object.keys(block).length) store.put(block, b); else store.delete(b);
          }
        }
        const metaStore = tx.objectStore("meta");
        for (const op of meta) {
          if (op.value === undefined) metaStore.delete(op.key); else metaStore.put(op.value, op.key);
        }
      } catch (error) {
        try { tx?.abort(); } catch { /* já encerrada */ }
        reject(error);
      }
    });
  }
}
