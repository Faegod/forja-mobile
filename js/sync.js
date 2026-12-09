// Sincronização manual por arquivo forja-sync v1: tradução fiel de backend/services/sync.py (PC) para o celular.
// As decisões por registro (novo, igual, duplicata, atualização, local mais novo, conflito, excluído aqui,
// dependente), as impressões digitais e as validações são as mesmas do PC; os testes conferem os dois lados.
import { pyObject, pyValue, isBlob, isInt, isReal, strictParse, JsonError } from "./pyjson.js";
import { sha256, sha256Bytes } from "./sha256.js";
import { nowIso } from "./store.js";

export class SyncError extends Error {}

const META = new Set(["uid", "sync_base"]);
const UID_RE = /^[A-Za-z0-9._:|-]{1,300}$/;
const DEVICE_RE = /^[0-9a-f]{32}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TOP_KEYS = ["app_version", "device_id", "device_kind", "exported_at", "format", "scope", "tables", "version"];
const B64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
// Fica só no PC: fotos (pesadas; as tiradas no celular seguem para o PC) e memórias do Coach (sem IA aqui).
export const NOT_STORED_ON_MOBILE = new Set(["coach_memory", "progress_photos", "photo_files"]);

export function validDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (y < 1) return false;
  const dt = new Date(Date.UTC(2000, m - 1, d));
  dt.setUTCFullYear(y);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export class Sync {
  constructor(state) {
    this.state = state;
    this.S = state.schema;
    this.stamps = new Set(this.S.stamps);
    this.catalog = new Set(this.S.catalog);
    this.dropped = new Set(this.S.dropped_references.map(([t, c]) => t + "." + c));
    this.dateColumns = new Set(this.S.date_columns);
  }

  spec(table) { return this.S.tables[table]; }
  label(table) { return this.S.labels[table] || table; }

  // ------------------------------------------------------------------------------ registros no formato do arquivo
  keyUid(table, values) {
    return "k." + table + "." + values.map((v) => (v === null ? "None" : String(v))).join("|");
  }

  localRecords(table) {
    const spec = this.spec(table);
    const st = this.state;
    const out = [];
    for (const [key, row] of st.rows(table)) {
      if (table === "app_settings" && !this.S.settings_keys.includes(row.key)) continue;
      if (table === "coach_memory" && row.active !== 1) continue;
      const record = {};
      for (const col of spec.fields) {
        let value = row[col];
        if (col in spec.fks && value !== null && value !== undefined) value = st.uidOf(spec.fks[col], value);
        if (this.dropped.has(table + "." + col)) value = null;
        record[col] = value === undefined ? null : value;
      }
      const uid = spec.keyed ? this.keyUid(table, this.S.keyed[table].map((c) => record[c])) : st.uidOf(table, key);
      out.push([key, { uid, ...record }]);
    }
    return out;
  }

  fingerprint(table, record) {
    return sha256(pyObject(record, this.state.kinds[table], META));
  }

  contentKey(table, record) {
    const skip = new Set([...META, ...(this.catalog.has(table) ? this.stamps : [])]);
    return sha256(pyObject(record, this.state.kinds[table], skip));
  }

  withoutStamps(table, record) {
    return pyObject(record, this.state.kinds[table], new Set([...META, ...this.stamps]));
  }

  // ------------------------------------------------------------------------------------------------ exportação
  exportPayload(scope = "completo", start = null, end = null) {
    if (!["completo", "periodo"].includes(scope)) throw new SyncError("Escolha exportação completa ou por período.");
    if (scope === "periodo") {
      if (!validDate(start || "") || !validDate(end || "")) throw new SyncError("Informe o período com datas válidas.");
      if (start > end) throw new SyncError("A data inicial é posterior à final.");
    } else {
      start = end = null;
    }
    let tables = {};
    const localKeys = new Map();
    for (const table of this.S.sync_tables) {
      if (this.S.pc_to_mobile_only.includes(table)) continue; // o celular nunca devolve memórias do Coach
      const rows = this.localRecords(table);
      for (const [key, rec] of rows) localKeys.set(table + "\u0001" + rec.uid, key);
      if (rows.length) tables[table] = rows.map(([, rec]) => rec);
    }
    if (scope === "periodo") tables = this.restrictToPeriod(tables, start, end);
    for (const [table, rows] of Object.entries(tables)) {
      for (const rec of rows) rec.sync_base = this.state.baseOf(table, localKeys.get(table + "\u0001" + rec.uid));
      tables[table] = rows.map(({ uid, sync_base, ...rest }) => ({ uid, sync_base, ...rest }));
      if (!tables[table].length) delete tables[table];
    }
    return { format: this.S.format, version: this.S.version, app_version: "mobile-" + this.S.mobile_version,
      device_id: this.state.device, device_kind: "mobile", exported_at: nowIso(),
      scope: { kind: scope, start, end }, tables };
  }

  restrictToPeriod(tables, start, end) {
    const keep = {};
    const byUid = {};
    for (const [t, rows] of Object.entries(tables)) {
      keep[t] = new Set();
      byUid[t] = new Map(rows.map((r) => [r.uid, r]));
    }
    for (const [table, col] of Object.entries(this.S.dated)) {
      keep[table] = new Set((tables[table] || []).filter((r) => r[col] && start <= String(r[col]).slice(0, 10)
        && String(r[col]).slice(0, 10) <= end).map((r) => r.uid));
    }
    for (const [table, col] of Object.entries(this.S.owned)) {
      const parent = this.spec(table).fks[col] || (table === "photo_files" ? "progress_photos" : null);
      keep[table] = new Set((tables[table] || []).filter((r) => keep[parent]?.has(r[col])).map((r) => r.uid));
    }
    for (const table of ["user_profile", "app_settings", "coach_memory"]) {
      if (byUid[table]) keep[table] = new Set(byUid[table].keys());
    }
    const pull = (table, record) => {
      for (const [col, parent] of Object.entries(this.spec(table).fks)) {
        const uid = record[col];
        if (uid && byUid[parent]?.has(uid) && !keep[parent].has(uid)) {
          keep[parent].add(uid);
          pull(parent, byUid[parent].get(uid));
        }
      }
    };
    for (const table of [...this.S.sync_tables].reverse()) {
      for (const uid of [...(keep[table] || [])]) if (byUid[table]?.has(uid)) pull(table, byUid[table].get(uid));
    }
    const out = {};
    for (const [t, rows] of Object.entries(tables)) out[t] = rows.filter((r) => keep[t]?.has(r.uid));
    return out;
  }

  // Texto do arquivo: números REAL como float do Python, para o PC ler exatamente os mesmos valores.
  exportText(payload) {
    const parts = [];
    for (const [table, rows] of Object.entries(payload.tables)) {
      const kinds = this.state.kinds[table];
      const body = rows.map((rec) => "  {" + Object.keys(rec).map((k) => JSON.stringify(k) + ":"
        + pyValue(rec[k], kinds[k])).join(",") + "}").join(",\n");
      parts.push(" " + JSON.stringify(table) + ": [\n" + body + "\n ]");
    }
    const head = ["format", "version", "app_version", "device_id", "device_kind", "exported_at"]
      .map((k) => " " + JSON.stringify(k) + ": " + JSON.stringify(payload[k]));
    head.push(' "scope": ' + JSON.stringify(payload.scope));
    return "{\n" + head.join(",\n") + ',\n "tables": {\n' + parts.join(",\n") + "\n }\n}\n";
  }

  exportFile(scope = "completo", start = null, end = null) {
    const payload = this.exportPayload(scope, start, end);
    const text = this.exportText(payload);
    if (new TextEncoder().encode(text).length > this.S.import_limit) {
      throw new SyncError("A exportação passaria do limite de importação. Exporte por período.");
    }
    const suffix = scope === "periodo" ? `${start}_a_${end}` : "completo";
    const count = Object.values(payload.tables).reduce((n, rows) => n + rows.length, 0);
    return { text, payload, count, filename: `forja-mobile-${suffix}-${payload.exported_at.slice(0, 10)}.json` };
  }

  // ------------------------------------------------------------------------------------------------- validação
  parse(text) {
    if (typeof text !== "string") throw new SyncError("O arquivo não é um JSON válido do Forja.");
    if (text.length > this.S.import_limit) throw new SyncError("O arquivo passa do limite de importação.");
    let payload;
    try {
      payload = strictParse(text);
    } catch (error) {
      if (error instanceof JsonError && error.message === "campo repetido") {
        throw new SyncError("Arquivo inválido: campo repetido.");
      }
      throw new SyncError("O arquivo não é um JSON válido do Forja.");
    }
    const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
    if (!isObj(payload) || Object.keys(payload).sort().join() !== TOP_KEYS.join()) {
      throw new SyncError("Este arquivo não é uma sincronização do Forja (forja-sync).");
    }
    if (payload.format !== this.S.format || typeof payload.version !== "number" || !Number.isInteger(payload.version)) {
      throw new SyncError("Este arquivo não é uma sincronização do Forja (forja-sync).");
    }
    if (payload.version !== this.S.version) {
      throw new SyncError(`A versão ${payload.version} do arquivo não é suportada (esperada ${this.S.version}). `
        + "Atualize o Forja nos dois aparelhos.");
    }
    if (typeof payload.app_version !== "string" || payload.app_version.length > 40) {
      throw new SyncError("Versão do aplicativo inválida no arquivo.");
    }
    if (typeof payload.device_id !== "string" || !DEVICE_RE.test(payload.device_id)) {
      throw new SyncError("Identificador do aparelho inválido.");
    }
    if (payload.device_id === this.state.device) {
      throw new SyncError("Este arquivo foi exportado por este mesmo aparelho. Importe-o no outro aparelho.");
    }
    if (!["pc", "mobile"].includes(payload.device_kind)) throw new SyncError("Tipo de aparelho inválido no arquivo.");
    if (typeof payload.exported_at !== "string" || payload.exported_at.length > 40
        || !/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?([+-]\d{2}:\d{2}|Z)?)?$/.test(payload.exported_at)
        || !validDate(payload.exported_at.slice(0, 10))) {
      throw new SyncError("Data de exportação inválida.");
    }
    const scope = payload.scope;
    if (!isObj(scope) || Object.keys(scope).sort().join() !== "end,kind,start"
        || !["completo", "periodo"].includes(scope.kind)) {
      throw new SyncError("Escopo da exportação inválido.");
    }
    for (const key of ["start", "end"]) {
      if (scope[key] !== null && (typeof scope[key] !== "string" || !DATE_RE.test(scope[key]))) {
        throw new SyncError("Período da exportação inválido.");
      }
    }
    const tables = payload.tables;
    if (!isObj(tables)) throw new SyncError("Lista de tabelas inválida.");
    const allowed = new Set(this.S.sync_tables);
    if (payload.device_kind !== "pc") for (const t of this.S.pc_to_mobile_only) allowed.delete(t);
    const unknown = Object.keys(tables).filter((t) => !allowed.has(t)).sort();
    if (unknown.length) {
      throw new SyncError("O arquivo traz dados que não podem ser importados aqui: "
        + unknown.join(", ").slice(0, 300) + ".");
    }
    let total = 0;
    for (const [table, rows] of Object.entries(tables)) {
      if (!Array.isArray(rows)) throw new SyncError(`Tabela ${this.label(table)} inválida.`);
      total += rows.length;
      if (total > this.S.max_rows) throw new SyncError("O arquivo tem registros demais.");
      const seen = new Set();
      for (const row of rows) {
        this.checkRow(table, row);
        if (seen.has(row.uid)) throw new SyncError(`Registro repetido em ${this.label(table)}.`);
        seen.add(row.uid);
      }
    }
    return payload;
  }

  checkRow(table, row) {
    const spec = this.spec(table);
    const label = this.label(table);
    const expected = new Set([...META, ...spec.fields]);
    if (row === null || typeof row !== "object" || Array.isArray(row)
        || Object.keys(row).length !== expected.size || !Object.keys(row).every((k) => expected.has(k))) {
      throw new SyncError(`Registro com campos inesperados em ${label}.`);
    }
    if (row.sync_base !== null && (typeof row.sync_base !== "string" || !HASH_RE.test(row.sync_base))) {
      throw new SyncError(`Base de sincronização inválida em ${label}.`);
    }
    if (typeof row.uid !== "string" || !UID_RE.test(row.uid)) throw new SyncError(`Identificador inválido em ${label}.`);
    if (table === "app_settings" && !this.S.settings_keys.includes(row.key)) {
      throw new SyncError("Configuração não permitida no arquivo.");
    }
    if (table === "user_profile" && row.id !== 1) throw new SyncError("Perfil com identificador inesperado.");
    const kinds = this.state.kinds[table];
    for (const col of spec.fields) {
      const value = row[col];
      if (this.dropped.has(table + "." + col)) {
        if (value !== null) throw new SyncError(`Referência não permitida em ${label}.`);
        continue;
      }
      if (col in spec.fks) {
        if (value !== null && (typeof value !== "string" || !UID_RE.test(value))) {
          throw new SyncError(`Referência inválida em ${label}.`);
        }
        continue;
      }
      this.checkValue(value, kinds[col], label, col);
      if (value !== null && value !== "" && this.dateColumns.has(col) && !validDate(value)) {
        throw new SyncError(`Data inválida em ${label}.`);
      }
    }
    if (table === "photo_files") {
      const bytes = decodeB64(row.content);
      if (bytes.length > this.S.photo_limit || row.mime !== imageType(bytes)) throw new SyncError("Foto inválida no arquivo.");
    }
  }

  checkValue(value, kind, label, col) {
    if (value === null) return;
    if (isBlob(kind)) {
      if (typeof value !== "string" || value.length > Math.floor(this.S.photo_limit * 4 / 3) + 8 || !B64_RE.test(value)) {
        throw new SyncError(`Conteúdo binário inválido em ${label}.`);
      }
      return;
    }
    if (isInt(kind)) {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        throw new SyncError(`Número inteiro inválido em ${label} (${col}).`);
      }
      return;
    }
    if (isReal(kind)) {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new SyncError(`Número inválido em ${label} (${col}).`);
      return;
    }
    if (typeof value !== "string" || value.length > this.S.max_text) {
      throw new SyncError(`Texto inválido em ${label} (${col}).`);
    }
  }

  // ------------------------------------------------------------------------------------------------ plano (prévia)
  summary(table, record) {
    const parts = [];
    const col = this.S.dated[table];
    if (col && record[col]) parts.push(String(record[col]));
    for (const c of this.S.summary_fields) {
      const v = record[c];
      if (typeof v === "string" && v) { parts.push(v.slice(0, 60)); break; }
    }
    for (const c of ["weight_kg", "amount_ml", "kcal", "value", "sleep_hours", "quantity", "calories_target"]) {
      if (record[c] !== null && record[c] !== undefined) { parts.push(`${c}=${record[c]}`); break; }
    }
    return parts.join(" · ") || this.label(table);
  }

  plan(payload, decisions = {}) {
    const st = this.state;
    const seenSource = (st.getMeta("imports", [])).some((i) => i.source_device === payload.device_id);
    const items = [];
    const willExist = Object.fromEntries(this.S.sync_tables.map((t) => [t, new Set()]));
    const matched = new Map();
    for (const table of this.S.sync_tables) {
      const rows = payload.tables[table];
      if (!rows || !rows.length || NOT_STORED_ON_MOBILE.has(table)) continue;
      const spec = this.spec(table);
      const local = new Map(this.localRecords(table));
      const byContent = new Map();
      const byNatural = new Map();
      for (const [key, record] of local) {
        const ck = this.contentKey(table, record);
        if (!byContent.has(ck)) byContent.set(ck, key);
        for (const cols of spec.unique) {
          const nk = this.naturalKey(table, cols, record);
          if (!byNatural.has(nk)) byNatural.set(nk, key);
        }
      }
      const ctx = { table, spec, local, byContent, byNatural, willExist, decisions, matched, seenSource };
      for (const record of rows) {
        const item = this.classify(record, ctx);
        items.push(item);
        if (item.local_id !== null) matched.set(table + "\u0001" + record.uid, local.get(item.local_id).uid);
        if (item.action !== "dependente" && (item.action !== "excluido_aqui" || item.choice === "arquivo")) {
          willExist[table].add(record.uid);
        }
      }
    }
    const counts = {};
    for (const item of items) {
      counts[item.table] ||= Object.fromEntries(this.S.actions.map((a) => [a, 0]));
      counts[item.table][item.action] += 1;
    }
    const digest = sha256(pyValue(items.map((i) => [i.table, i.uid, i.action, i.local_id, i.incoming_fp, i.local_fp])));
    return { items, counts, plan_hash: digest };
  }

  naturalKey(table, cols, record) {
    const kinds = this.state.kinds[table];
    return cols.join(",") + "=" + cols.map((c) => pyValue(record[c], kinds[c])).join("\u0001");
  }

  comparable(record, spec, matched) {
    const out = { ...record };
    for (const [col, parent] of Object.entries(spec.fks)) {
      if (out[col] !== null) {
        const m = matched.get(parent + "\u0001" + out[col]);
        if (m !== undefined) out[col] = m;
      }
    }
    return out;
  }

  existingParent(table, uid) {
    if (this.spec(table).keyed) return null;
    const key = this.state.localFor(table, uid);
    if (key === null) return null;
    return this.state.rows(table).has(key) ? key : null;
  }

  classify(record, { table, spec, local, byContent, byNatural, willExist, decisions, matched, seenSource }) {
    const st = this.state;
    const uid = record.uid;
    const incomingFp = this.fingerprint(table, record);
    const cmp = this.comparable(record, spec, matched);
    const item = { table, uid, action: "novo", local_id: null, incoming_fp: incomingFp, local_fp: null,
      choice: null, summary: this.summary(table, record), local_summary: null };
    for (const [col, parent] of Object.entries(spec.fks)) {
      const ref = record[col];
      if (ref !== null && !willExist[parent].has(ref) && this.existingParent(parent, ref) === null) {
        item.action = "dependente";
        return item;
      }
    }
    let known;
    let localId;
    if (spec.keyed) {
      const kinds = st.kinds[table];
      const want = this.S.keyed[table].map((c) => pyValue(cmp[c], kinds[c])).join("\u0001");
      localId = null;
      for (const [key, rec] of local) {
        if (this.S.keyed[table].map((c) => pyValue(rec[c], kinds[c])).join("\u0001") === want) { localId = key; break; }
      }
      known = localId;
      if (localId === null && (st.byUid.get(table).has(uid) || (record.sync_base !== null && seenSource))) {
        known = "excluido";
      }
    } else {
      known = st.localFor(table, uid);
      localId = known !== null && local.has(known) ? known : null;
    }
    if (localId !== null) {
      const current = local.get(localId);
      const localFp = this.fingerprint(table, current);
      const base = st.baseOf(table, localId);
      Object.assign(item, { local_id: localId, local_fp: localFp, local_summary: this.summary(table, current) });
      if (incomingFp === localFp || this.withoutStamps(table, current) === this.withoutStamps(table, cmp)) {
        item.action = "igual";
      } else if (record.sync_base !== null && record.sync_base === localFp) {
        item.action = "atualizacao";
      } else if (base !== null && incomingFp === base) {
        item.action = "local_mais_novo";
      } else {
        item.action = "conflito";
      }
    } else if (known !== null) {
      item.action = "excluido_aqui";
    } else {
      let natural = null;
      for (const cols of spec.unique) {
        natural = byNatural.get(this.naturalKey(table, cols, cmp));
        if (natural !== undefined) break;
        natural = null;
      }
      if (natural !== null) {
        const current = local.get(natural);
        Object.assign(item, { local_id: natural, local_fp: this.fingerprint(table, current),
          local_summary: this.summary(table, current) });
        item.action = this.withoutStamps(table, current) === this.withoutStamps(table, cmp) ? "duplicata" : "conflito";
      } else {
        const same = byContent.get(this.contentKey(table, cmp));
        if (same !== undefined) {
          Object.assign(item, { local_id: same, local_fp: this.fingerprint(table, local.get(same)), action: "duplicata",
            local_summary: this.summary(table, local.get(same)) });
        }
      }
    }
    if (item.action === "conflito" || item.action === "excluido_aqui") {
      const choice = decisions[`${table}:${uid}`];
      item.choice = choice === "local" || choice === "arquivo" ? choice : "local";
    }
    return item;
  }

  // ------------------------------------------------------------------------------------------------- aplicação
  // Deve rodar dentro de state.transaction (tudo ou nada).
  apply(payload, items) {
    const st = this.state;
    const records = new Map();
    for (const [t, rows] of Object.entries(payload.tables)) for (const r of rows) records.set(t + "\u0001" + r.uid, r);
    const resolved = new Map();
    const applied = { inseridos: 0, atualizados: 0, vinculados: 0, mantidos: 0, ignorados: 0 };
    for (const item of items) {
      const { table, uid, action, choice } = item;
      const record = records.get(table + "\u0001" + uid);
      const spec = this.spec(table);
      if (action === "dependente") { applied.ignorados += 1; continue; }
      const keepLocal = ["igual", "duplicata", "local_mais_novo"].includes(action)
        || (["conflito", "excluido_aqui"].includes(action) && choice !== "arquivo");
      if (keepLocal) {
        if (item.local_id !== null) {
          resolved.set(table + "\u0001" + uid, item.local_id);
          if (action === "igual" || action === "duplicata") st.remember(table, item.local_id, uid, item.incoming_fp);
          applied[action === "duplicata" ? "vinculados" : "mantidos"] += 1;
        } else {
          applied.ignorados += 1;
        }
        continue;
      }
      const values = this.localValues(table, record, spec, resolved);
      let key;
      if ((action === "atualizacao" || action === "conflito") && item.local_id !== null) {
        st.put(table, item.local_id, st.complete(table, values));
        key = item.local_id;
        applied.atualizados += 1;
      } else {
        if (action === "excluido_aqui") st.forgetUid(table, uid);
        const complete = st.complete(table, values);
        if (spec.keyed) key = st.keyedKey(table, complete);
        else key = st.rows(table).has(uid) || st.byUid.get(table).has(uid) ? st.newKey(table) : uid;
        if (st.rows(table).has(key)) throw new SyncError(`Registro duplicado em ${this.label(table)}.`);
        st.put(table, key, complete);
        applied.inseridos += 1;
      }
      resolved.set(table + "\u0001" + uid, key);
      st.remember(table, key, uid, item.incoming_fp);
    }
    return applied;
  }

  localValues(table, record, spec, resolved) {
    const values = {};
    for (const col of spec.fields) {
      let value = record[col];
      if (col in spec.fks && value !== null) {
        const parent = spec.fks[col];
        const key = resolved.get(parent + "\u0001" + value) ?? this.existingParent(parent, value);
        if (key === null || key === undefined) {
          throw new SyncError(`Um registro de ${this.label(table)} aponta para um registro inexistente.`);
        }
        value = key;
      }
      values[col] = value;
    }
    return values;
  }

  previousImport(fileHash) {
    const found = this.state.getMeta("imports", []).filter((i) => i.file_sha256 === fileHash);
    return found.length ? found[found.length - 1].imported_at : null;
  }

  // Prévia completa de um arquivo (nada é gravado).
  preview(text, decisions = {}) {
    const payload = this.parse(text);
    const result = this.plan(payload, decisions);
    const fileHash = sha256Bytes(new TextEncoder().encode(text));
    const skipped = Object.entries(payload.tables).filter(([t, rows]) => NOT_STORED_ON_MOBILE.has(t) && rows.length)
      .map(([t, rows]) => ({ table: t, label: this.label(t), count: rows.length }));
    return { payload, ...result, file_sha256: fileHash, already_imported_at: this.previousImport(fileHash), skipped };
  }

  // Confirma a prévia: só vale se nada mudou desde ela (mesma impressão digital do plano).
  async commit(text, planHash, decisions = {}) {
    const st = this.state;
    return st.transaction(() => {
      const payload = this.parse(text);
      const result = this.plan(payload, decisions);
      if (result.plan_hash !== planHash) {
        throw new SyncError("Os dados mudaram desde a prévia. Gere a prévia de novo antes de confirmar.");
      }
      const applied = this.apply(payload, result.items);
      const counts = { ...applied, conflitos: result.items.filter((i) => i.action === "conflito").length };
      const imports = [...st.getMeta("imports", []), {
        file_sha256: sha256Bytes(new TextEncoder().encode(text)), source_device: payload.device_id,
        source_kind: payload.device_kind, exported_at: payload.exported_at, imported_at: nowIso(), counts,
      }];
      st.setMeta("imports", imports.slice(-200));
      return counts;
    }, { track: false });
  }
}

export function decodeB64(text) {
  if (typeof text !== "string" || !B64_RE.test(text)) throw new SyncError("Conteúdo binário inválido.");
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function encodeB64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function imageType(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return "image/png";
  if (String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP") {
    return "image/webp";
  }
  return null;
}
