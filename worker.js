/**
 * Forja Mobile — backend local num Web Worker (a interface nunca trava esperando o Python).
 * Carrega o Pyodide e o backend do Forja (tudo hospedado no próprio site, versões fixadas), monta o SQLite em
 * IndexedDB (IDBFS) e atende os pedidos /api/ da página. Depois de cada pedido que altera o banco, grava no
 * IndexedDB antes de responder: o que a tela confirma já está salvo, mesmo se o app for fechado em seguida.
 */
import { loadPyodide } from "./py/pyodide/pyodide.mjs";

const PY = new URL("./py/", import.meta.url);
const WHEELS = ["pydantic-2.12.5-py3-none-any.whl", "pydantic_core-2.41.5-cp314-cp314-pyemscripten_2026_0_wasm32.whl"]; // preenchido pelo build (pydantic e pydantic_core do Pyodide, conferidos por hash)
const DB_DIR = "/persist";
let py;
let handle;
let queue = Promise.resolve();

const progress = (text) => postMessage({ type: "progress", text });

function syncfs(populate) {
  return new Promise((resolve, reject) => py.FS.syncfs(populate, (err) => (err ? reject(err) : resolve())));
}

function stamp() {
  // Data de modificação dos arquivos do banco: só grava no IndexedDB o que mudou.
  const out = {};
  for (const name of py.FS.readdir(DB_DIR)) {
    if (name === "." || name === "..") continue;
    try {
      const st = py.FS.stat(`${DB_DIR}/${name}`);
      out[name] = `${st.mtime?.getTime?.() ?? st.mtime}:${st.size}`;
    } catch { /* arquivo removido no meio */ }
  }
  return JSON.stringify(out);
}

async function boot() {
  const t0 = performance.now();
  progress("Carregando o Forja neste aparelho…");
  py = await loadPyodide({ indexURL: new URL("pyodide/", PY).href, stdout: () => {}, stderr: () => {} });
  const t1 = performance.now();
  await py.loadPackage(WHEELS.map((name) => new URL(`pyodide/${name}`, PY).href), { messageCallback: () => {} });
  const bundle = await fetch(new URL("forja-py.zip", PY));
  if (!bundle.ok) throw new Error("pacote do aplicativo ausente");
  py.unpackArchive(await bundle.arrayBuffer(), "zip", { extractDir: "/forja" });
  progress("Abrindo seus dados…");
  py.FS.mkdirTree(DB_DIR);
  py.FS.mount(py.FS.filesystems.IDBFS, {}, DB_DIR);
  await syncfs(true); // lê do IndexedDB o banco salvo
  const t2 = performance.now();
  py.runPython(`import os, sys
sys.path[:0] = ["/forja/app", "/forja/site"]
os.environ["FORJALOCAL_MOBILE"] = "1"`);
  const info = py.runPython(`from forja_mobile import bridge
bridge.boot("${DB_DIR}/academia.db")`).toJs({ dict_converter: Object.fromEntries });
  await syncfs(false); // banco novo ou migrado já fica salvo
  handle = py.globals.get("bridge").handle;
  const t3 = performance.now();
  return { ...info, timings_ms: { pyodide: Math.round(t1 - t0), app: Math.round(t2 - t1), db: Math.round(t3 - t2),
    total: Math.round(t3 - t0) } };
}

async function serve({ id, method, url, headers, body }) {
  const before = stamp();
  let status = 500;
  let outHeaders = [["content-type", "application/json"]];
  let outBody = new TextEncoder().encode('{"error":true,"message_pt":"Erro interno no Forja Mobile."}').buffer;
  let result;
  try {
    result = await handle(method, url, py.toPy(headers), new Uint8Array(body));
    const [s, h, b] = result.toJs({ create_pyproxies: false });
    status = s;
    outHeaders = h;
    outBody = b.slice().buffer; // cópia para fora da memória do WebAssembly
  } catch (err) {
    console.error(err);
  } finally {
    result?.destroy?.();
  }
  if (stamp() !== before) {
    try {
      await syncfs(false);
    } catch (err) {
      status = 507;
      outBody = new TextEncoder().encode(JSON.stringify({ error: true,
        message_pt: "Não foi possível salvar no armazenamento do aparelho. Libere espaço e tente de novo." })).buffer;
    }
  }
  postMessage({ type: "response", id, status, headers: outHeaders, body: outBody }, [outBody]);
}

const started = boot().then((info) => postMessage({ type: "ready", info }))
  .catch((err) => postMessage({ type: "fatal", message: String(err?.message || err).slice(0, 300) }));

self.addEventListener("message", ({ data }) => {
  if (data?.type !== "request") return;
  // Um pedido por vez: as transações do SQLite nunca se misturam.
  queue = queue.then(() => started).then(() => serve(data));
});
