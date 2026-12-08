/**
 * Forja Mobile: liga o frontend do Forja (copiado sem alterações) ao backend do Forja que roda neste aparelho,
 * dentro de um Web Worker (Pyodide). Nenhuma chamada sai do aparelho: as rotas /api/ são atendidas localmente.
 * Carregado antes de app.js (ordem dos módulos no index.html).
 */
import { downloadFrom } from "./js/views/sync.js";

const AI_ROUTES = new Set(["chat", "ia"]); // telas que dependem da IA do PC
const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module", name: "forja-backend" });
const pending = new Map();
let seq = 0;
let bootStatus;

function status(text, warning = false) {
  if (!bootStatus) {
    bootStatus = document.createElement("div");
    bootStatus.id = "mobile-boot";
    bootStatus.setAttribute("role", "status");
    document.querySelector(".main-area")?.prepend(bootStatus);
  }
  bootStatus.className = `alert-box${warning ? " warning" : ""}`;
  bootStatus.textContent = text;
}

const ready = new Promise((resolve, reject) => {
  worker.addEventListener("message", ({ data }) => {
    if (data.type === "progress") status(data.text);
    else if (data.type === "ready") {
      bootStatus?.remove();
      bootStatus = null;
      window.__forjaMobile = data.info; // diagnóstico (tempos de abertura, versão do esquema)
      resolve(data.info);
    } else if (data.type === "fatal") {
      status(`Não foi possível abrir o Forja neste aparelho: ${data.message}`, true);
      reject(new Error(data.message));
    } else if (data.type === "response") {
      pending.get(data.id)?.(data);
      pending.delete(data.id);
    }
  });
  worker.addEventListener("error", (event) => {
    status(`Não foi possível abrir o Forja neste aparelho: ${event.message || "erro no carregamento"}`, true);
    reject(new Error(event.message || "worker"));
  });
});

async function localFetch(input, init) {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const body = ["GET", "HEAD"].includes(request.method) ? new ArrayBuffer(0) : await request.arrayBuffer();
  await ready;
  const id = ++seq;
  const answer = await new Promise((resolve) => {
    pending.set(id, resolve);
    worker.postMessage({ type: "request", id, method: request.method, url: url.pathname + url.search,
      headers: [...request.headers], body }, [body]);
  });
  const empty = [204, 205, 304].includes(answer.status) || request.method === "HEAD";
  return new Response(empty ? null : answer.body, { status: answer.status, headers: answer.headers });
}

// Toda chamada do app a /api/ é atendida pelo backend local; o resto (arquivos do próprio site) segue normal.
const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const raw = input instanceof Request ? input.url : String(input);
  const url = new URL(raw, location.href);
  if (url.origin === location.origin && url.pathname.startsWith("/api/")) return localFetch(input, init);
  return nativeFetch(input, init);
};

// Fotos de progresso: <img src="/api/..."> vira um blob gerado localmente (sem pedido ao servidor do site).
async function localImage(img) {
  const path = img.getAttribute("src");
  img.dataset.localSrc = path;
  img.removeAttribute("src");
  try {
    const response = await localFetch(path);
    if (response.ok) img.src = URL.createObjectURL(await response.blob());
  } catch {
    /* a imagem fica vazia; a tela continua utilizável */
  }
}
new MutationObserver((records) => {
  for (const record of records) {
    const nodes = record.type === "attributes" ? [record.target] : [...record.addedNodes];
    for (const node of nodes) {
      if (node.nodeType !== 1) continue;
      const images = node.matches?.('img[src^="/api/"]') ? [node] : [...(node.querySelectorAll?.('img[src^="/api/"]') || [])];
      images.forEach(localImage);
    }
  }
}).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });

// Links de arquivo (/api/...): gerados localmente e entregues pelo compartilhamento do iPhone.
document.addEventListener("click", (event) => {
  const link = event.target.closest?.('a[href^="/api/"]');
  if (!link) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  downloadFrom(link.getAttribute("href")).catch((err) => status(err.message, true));
}, true);

// Telas da IA ficam só no PC: saem da navegação e o endereço leva às Configurações (onde isso é explicado).
function guardRoute() {
  if (AI_ROUTES.has(location.hash.slice(1))) location.replace("#settings");
}
for (const route of AI_ROUTES) {
  document.querySelectorAll(`[data-route="${route}"]`).forEach((el) => (el.closest("li") || el).remove());
}
guardRoute();
window.addEventListener("hashchange", guardRoute);
document.documentElement.classList.add("forja-mobile");
status("Abrindo o Forja neste aparelho…");

// Pede ao navegador para não apagar os dados locais por falta de espaço (quando suportado).
navigator.storage?.persist?.().catch(() => {});
