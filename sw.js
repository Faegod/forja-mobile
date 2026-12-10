// Service worker do Forja Mobile: guarda o app inteiro no aparelho para abrir sem internet.
// Nenhum dado do usuário passa por aqui (os registros ficam no IndexedDB). A versão nova só assume quando o app
// é fechado por completo, para nunca trocar o código no meio de um registro.
const BUILD = "557bf50ab0daae4b";
const CACHE = "forja-mobile-" + BUILD;
const ASSETS = ["./", "app.css", "icons/icon-192.png", "icons/icon-512.png", "index.html", "js/actions.js", "js/app.js", "js/forms.js", "js/idb.js", "js/meal.js", "js/pyjson.js", "js/schema.js", "js/sha256.js", "js/store.js", "js/sync.js", "js/ui.js", "js/workout.js", "manifest.webmanifest"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map((a) => new Request(a, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k.startsWith("forja-mobile-") && k !== CACHE).map((k) => caches.delete(k)))));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(request, { ignoreSearch: true })
      || (request.mode === "navigate" ? await cache.match("./") : undefined);
    return hit || fetch(request);
  }));
});
