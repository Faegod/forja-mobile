// Dados do celular: registros no mesmo formato das tabelas do PC, guardados no IndexedDB e mantidos em memória.
//
// Cada registro tem uma chave local (texto). Registros criados aqui usam "<aparelho>.<tabela>.<n>" com n sempre
// crescente (como AUTOINCREMENT: um número apagado nunca é reutilizado). Registros vindos de outro aparelho usam o
// uid de origem. Chaves estrangeiras guardam a chave local do pai. A identidade (uid trocado com o outro aparelho
// e impressão digital da última versão compartilhada) fica à parte e sobrevive à exclusão do registro, como a
// tabela sync_identity do PC.
import { pyValue } from "./pyjson.js";

export const SEP = "\u0001";

export function nowIso(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:`
    + `${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

export function today(date = new Date()) {
  return nowIso(date).slice(0, 10);
}

export function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

// Persistência em memória (testes no Node). A do navegador está em idb.js, com a mesma interface.
export class MemoryAdapter {
  constructor() { this.data = { rows: new Map(), ident: new Map(), meta: new Map() }; this.fail = false; }
  async loadAll() {
    return { rows: [...this.data.rows.values()], ident: [...this.data.ident.values()],
      meta: [...this.data.meta.entries()].map(([k, v]) => ({ k, v })) };
  }
  async commit(ops) {
    if (this.fail) throw new Error("falha simulada de gravação");
    for (const op of ops) {
      if (op.value === undefined) this.data[op.store].delete(op.key);
      else this.data[op.store].set(op.key, structuredClone(op.value));
    }
  }
}

export class State {
  constructor(schema, adapter) {
    this.schema = schema;
    this.adapter = adapter;
    this.tables = new Map(schema.sync_tables.map((t) => [t, new Map()]));
    this.byLocal = new Map(schema.sync_tables.map((t) => [t, new Map()]));
    this.byUid = new Map(schema.sync_tables.map((t) => [t, new Map()]));
    this.meta = new Map();
    this.kinds = {};
    for (const [t, spec] of Object.entries(schema.tables)) {
      this.kinds[t] = Object.fromEntries(spec.columns.map(([name, kind]) => [name, kind]));
    }
    this.pending = null;
    this.listeners = new Set();
  }

  static async open(schema, adapter) {
    const state = new State(schema, adapter);
    const data = await adapter.loadAll();
    for (const row of data.rows) state.tables.get(row.t)?.set(row.k, row.d);
    for (const row of data.ident) {
      if (!state.byLocal.has(row.t)) continue;
      state.byLocal.get(row.t).set(row.k, { uid: row.u, fp: row.f });
      state.byUid.get(row.t).set(row.u, row.k);
    }
    for (const { k, v } of data.meta) state.meta.set(k, v);
    if (!/^[0-9a-f]{32}$/.test(state.meta.get("device_id") || "")) {
      await state.transaction(() => state.setMeta("device_id", randomHex(16)));
    }
    return state;
  }

  get device() { return this.meta.get("device_id"); }
  get dirtyCount() { return this.getMeta("dirty", []).filter((k) => this.tables.get(k.split(SEP)[0])?.has(k.split(SEP)[1])).length; }
  rows(table) { return this.tables.get(table); }
  get(table, key) { return this.tables.get(table).get(key); }
  getMeta(key, fallback = null) { return this.meta.has(key) ? this.meta.get(key) : fallback; }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  // Toda gravação passa por aqui: muda a memória, grava no disco de uma vez (atômico) e desfaz se o disco falhar.
  // track=false nas importações: só o que o usuário registra aqui conta como "a enviar ao PC".
  async transaction(fn, { track = true } = {}) {
    if (this.pending) throw new Error("transação aninhada");
    const tx = { ops: [], undo: [], touched: new Map() };
    this.pending = tx;
    let result;
    try {
      result = fn();
      if (result && typeof result.then === "function") throw new Error("transação deve ser síncrona");
      if (track && tx.touched.size) {
        const dirty = new Set(this.getMeta("dirty", []));
        for (const [k, alive] of tx.touched) if (alive) dirty.add(k); else dirty.delete(k);
        this.setMeta("dirty", [...dirty]);
      }
    } catch (error) {
      this.pending = null;
      this.rollback(tx);
      throw error;
    }
    this.pending = null;
    if (tx.ops.length) {
      try {
        await this.adapter.commit(tx.ops);
      } catch (error) {
        this.rollback(tx);
        throw error;
      }
      for (const fn2 of this.listeners) fn2();
    }
    return result;
  }

  rollback(tx) {
    for (const undo of tx.undo.reverse()) undo();
  }

  _tx() {
    if (!this.pending) throw new Error("gravação fora de transação");
    return this.pending;
  }

  put(table, key, record) {
    const tx = this._tx();
    const map = this.tables.get(table);
    const had = map.has(key);
    const old = map.get(key);
    map.set(key, record);
    tx.undo.push(() => (had ? map.set(key, old) : map.delete(key)));
    tx.ops.push({ store: "rows", key: table + SEP + key, value: { t: table, k: key, d: record } });
    tx.touched.set(table + SEP + key, true);
  }

  del(table, key) {
    const tx = this._tx();
    const map = this.tables.get(table);
    if (!map.has(key)) return false;
    const old = map.get(key);
    map.delete(key);
    tx.undo.push(() => map.set(key, old));
    tx.ops.push({ store: "rows", key: table + SEP + key, value: undefined });
    tx.touched.set(table + SEP + key, false);
    return true;
  }

  setMeta(key, value) {
    const tx = this._tx();
    const had = this.meta.has(key);
    const old = this.meta.get(key);
    if (value === undefined) this.meta.delete(key);
    else this.meta.set(key, value);
    tx.undo.push(() => (had ? this.meta.set(key, old) : this.meta.delete(key)));
    tx.ops.push({ store: "meta", key, value });
  }

  // ---------------------------------------------------------------------------------- identidade (sync_identity)
  uidOf(table, key) {
    const mapped = this.byLocal.get(table).get(key);
    return mapped ? mapped.uid : key;
  }

  baseOf(table, key) {
    const mapped = this.byLocal.get(table).get(key);
    return mapped ? mapped.fp : null;
  }

  localFor(table, uid) {
    const known = this.byUid.get(table).get(uid);
    if (known !== undefined) return known;
    const prefix = `${this.device}.${table}.`;
    return uid.startsWith(prefix) && /^\d+$/.test(uid.slice(prefix.length)) ? uid : null;
  }

  remember(table, key, uid, fp) {
    const tx = this._tx();
    const local = this.byLocal.get(table);
    const byUid = this.byUid.get(table);
    const old = local.get(key);
    if (old && old.uid !== uid) return; // já ligado a outro uid: a identidade não é trocada
    const owner = byUid.get(uid);
    if (owner !== undefined && owner !== key) return;
    local.set(key, { uid, fp });
    byUid.set(uid, key);
    tx.undo.push(() => {
      if (old) local.set(key, old); else local.delete(key);
      if (owner === undefined) byUid.delete(uid);
    });
    tx.ops.push({ store: "ident", key: table + SEP + key, value: { t: table, k: key, u: uid, f: fp } });
  }

  forgetUid(table, uid) {
    const tx = this._tx();
    const key = this.byUid.get(table).get(uid);
    if (key === undefined) return;
    const old = this.byLocal.get(table).get(key);
    this.byUid.get(table).delete(uid);
    this.byLocal.get(table).delete(key);
    tx.undo.push(() => { this.byUid.get(table).set(uid, key); this.byLocal.get(table).set(key, old); });
    tx.ops.push({ store: "ident", key: table + SEP + key, value: undefined });
  }

  // ---------------------------------------------------------------------------------- criação de registros
  newKey(table) {
    const seqKey = "seq:" + table;
    let n = this.getMeta(seqKey, 0);
    const prefix = `${this.device}.${table}.`;
    do { n += 1; } while (this.tables.get(table).has(prefix + n) || this.byUid.get(table).has(prefix + n));
    this.setMeta(seqKey, n);
    return prefix + n;
  }

  keyedKey(table, record) {
    return "k." + table + "." + this.schema.keyed[table].map((c) => String(record[c])).join("|");
  }

  // Registro completo com as colunas do PC: o que não foi informado recebe o padrão do banco do PC.
  complete(table, values, stamp = nowIso()) {
    const spec = this.schema.tables[table];
    const out = {};
    for (const [name, kind, notnull, dflt] of spec.columns) {
      if (name === "id" && !spec.keyed) continue;
      let value = Object.prototype.hasOwnProperty.call(values, name) ? values[name] : undefined;
      if (value === undefined && (name === "created_at" || name === "updated_at")) value = stamp;
      if (value === undefined) value = dflt;
      if (value === undefined) value = null;
      if (value === null && notnull) throw new Error(`Campo obrigatório ausente: ${table}.${name}`);
      pyValue(value, kind); // valida números finitos
      out[name] = value;
    }
    for (const name of Object.keys(values)) {
      if (!(name in out) && !(name === "id" && !spec.keyed)) throw new Error(`Campo desconhecido: ${table}.${name}`);
    }
    return out;
  }

  insert(table, values, stamp) {
    const record = this.complete(table, values, stamp);
    const key = this.schema.tables[table].keyed ? this.keyedKey(table, record) : this.newKey(table);
    this.put(table, key, record);
    return key;
  }

  update(table, key, changes, { touch = true } = {}) {
    const current = this.get(table, key);
    if (!current) throw new Error("Registro não encontrado.");
    const next = { ...current, ...changes };
    if (touch && "updated_at" in current && !("updated_at" in changes)) next.updated_at = nowIso();
    this.put(table, key, this.complete(table, next));
    return key;
  }

  find(table, predicate) {
    for (const [key, rec] of this.tables.get(table)) if (predicate(rec, key)) return [key, rec];
    return null;
  }

  filter(table, predicate = () => true) {
    const out = [];
    for (const [key, rec] of this.tables.get(table)) if (predicate(rec, key)) out.push([key, rec]);
    return out;
  }

  isOwn(table, key) {
    return key.startsWith(`${this.device}.${table}.`);
  }
}
