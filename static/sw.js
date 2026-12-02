"use strict";

// Cache names include the scope so two projects on the same Pages domain can
// upgrade independently. Bump the version when shipping changed static files.
const prefix = "comeback-book:" + self.registration.scope + ":";
const cacheName = prefix + "v2";
const paths = [
  "./", "./index.html", "./style.css", "./app.js", "./mobile-store.js",
  "./mobile-intake.js", "./vision-models.js", "./photo.js", "./install.js", "./manifest.webmanifest",
  "./icon-180.png", "./icon-192.png", "./icon-512.png", "./bento.png", "./camp.png",
  "./grass-island.png", "./mossling.png", "./mossling-clear.png", "./journal.png"
];
const assets = new Set(paths.map(path => new URL(path, self.registration.scope).href));

self.addEventListener("install", event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(
    [...assets].map(url => new Request(url, { cache: "reload" }))
  )));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // The shell may have a launch query, e.g. an explicitly selected desktop mode.
  if (request.mode === "navigate") {
    // Views such as #settings all share the same offline document.
    url.search = "";
    url.hash = "";
  }
  if (!assets.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return (await cache.match(url.href)) || fetch(request);
  })());
});
