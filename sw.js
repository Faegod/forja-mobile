/**
 * Forja Mobile — service worker: guarda o site inteiro (telas, Python e Pyodide) para funcionar sem internet.
 * Não intercepta dados: as rotas /api/ são atendidas pelo Worker da página. Uma versão nova é baixada em segundo
 * plano e passa a valer na próxima abertura do app (nunca troca arquivos no meio do uso).
 */
const BUILD = "4911f51a5028d27d";
const CACHE = `forja-mobile-${BUILD}`;
const ASSETS = ["./", "boot.js", "css/ai.css", "css/modules.css", "css/routine.css", "css/styles.css", "icons/icon-192.png", "icons/icon-512.png", "index.html", "js/api.js", "js/app.js", "js/reminders.js", "js/sheet.js", "js/vendor/chart.umd.min.js", "js/views/ai.js", "js/views/briefing.js", "js/views/chat.js", "js/views/habits.js", "js/views/meals.js", "js/views/nutrition.js", "js/views/nutrition_coach.js", "js/views/profile.js", "js/views/progress.js", "js/views/recovery.js", "js/views/routine.js", "js/views/settings.js", "js/views/shared.js", "js/views/shopping.js", "js/views/sync.js", "js/views/weekly.js", "js/views/workout.js", "js/views/workout_coach.js", "manifest.webmanifest", "py/forja-py.zip", "py/pyodide/pydantic-2.12.5-py3-none-any.whl", "py/pyodide/pydantic_core-2.41.5-cp314-cp314-pyemscripten_2026_0_wasm32.whl", "py/pyodide/pyodide-lock.json", "py/pyodide/pyodide.asm.mjs", "py/pyodide/pyodide.asm.wasm", "py/pyodide/pyodide.mjs", "py/pyodide/python_stdlib.zip", "worker.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map((a) => new Request(a, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("forja-mobile-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(caches.match("./", { cacheName: CACHE }).then((hit) => hit || fetch(request)));
    return;
  }
  event.respondWith(caches.match(request, { cacheName: CACHE, ignoreSearch: true })
    .then((hit) => hit || fetch(request)));
});
