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
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/'))return;if(e.request.mode==='navigate'){e.respondWith(fetch(e.request).catch(()=>caches.match('/index.html')));return;}if(URLS.includes(u.pathname))e.respondWith(caches.open(CACHE).then(cache=>cache.match(u.pathname,{ignoreVary:true})).then(hit=>hit||fetch(e.request)));});`,
          });
        },
      },
    ],
  };
});
