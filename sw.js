const CACHE_NAME = "weatherly-shell-v2";
const SHELL_FILES = [
  "./weather.html",
  "./weather.css",
  "./weather.js",
  "./weather-aqi.js",
  "./weather-units.js",
  "./weather-validation.js",
  "./weather-report.js",
  "./manifest.webmanifest",
  "./weatherly-icon.svg"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_FILES))
  );
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);

  if (url.protocol === "http:" || url.protocol === "https:") {
    if (url.hostname !== self.location.hostname) return;
  }

  event.respondWith(
    fetch(event.request).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
      }
      return response;
    }).catch(() => caches.match(event.request).then(cached => {
      if (cached) return cached;
      if (event.request.mode === "navigate") {
        return caches.match("./weather.html");
      }
      return Promise.reject(new Error("Offline resource unavailable."));
    }))
  );
});
