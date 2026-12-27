import { defineConfig, loadEnv } from "vite";
export default defineConfig(({ mode }) => {
  const origin =
    process.env.API_ORIGIN ||
    loadEnv(mode, process.cwd(), "API_").API_ORIGIN ||
    "http://127.0.0.1:3000";
  return {
    server: {
      proxy: {
        "/api": origin,
        "/ws": {
          target: origin,
          ws: true,
        },
      },
    },
    plugins: [
      {
        name: "offline-shell",
        generateBundle(_, bundle) {
          const urls = [
            "/",
            "/index.html",
            "/mark.svg",
            "/icon-192.png",
            "/icon-512.png",
            "/icon-maskable.png",
            "/apple-touch-icon.png",
            "/stadium.jpg",
            "/fixtures-stadium.jpg",
            "/fixtures-artwork.jpg",
            "/cricket-replay.jpg",
            "/manifest.webmanifest",
            ...Object.keys(bundle)
              .filter((x) => x.startsWith("assets/"))
              .map((x) => "/" + x),
          ];
          const cache = "krikbuzz-shell-" + Date.now();
          this.emitFile({
            type: "asset",
            fileName: "sw.js",
            source: `importScripts("/push-worker.js");
const CACHE=${JSON.stringify(cache)},URLS=${JSON.stringify(urls)};
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(URLS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('krikbuzz-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
async function loadPage(request) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(request, { signal: controller.signal });
    if (response.status < 500) return response;
  } catch {
    // Offline navigations use the installed shell and saved scorecard.
  } finally {
    clearTimeout(timeout);
  }
  const cache = await caches.open(CACHE);
  return (await cache.match('/index.html')) || Response.error();
}
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(loadPage(event.request));
  } else if (URLS.includes(url.pathname)) {
    event.respondWith(caches.open(CACHE).then(cache => cache.match(url.pathname, { ignoreVary: true })).then(hit => hit || fetch(event.request)));
  }
});`,
          });
        },
      },
    ],
  };
});
