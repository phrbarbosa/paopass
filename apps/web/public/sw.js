// Service worker: offline app shell only. It never touches /api (always network, never cached)
// or /ext (the extension packages: Firefox's install prompt and downloads see the plain network
// response), and only stores same-origin, non-redirected responses (type "basic").
const CACHE = "paopass-shell-v2";
const SHELL = ["/", "/theme-boot.js", "/manifest.webmanifest", "/favicon.svg", "/brand/logo.svg"];

const cacheable = (res) => res && res.ok && res.type === "basic" && !res.redirected;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (
    e.request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/ext/")
  )
    return;
  if (url.pathname.startsWith("/assets/")) {
    // Content-hashed, immutable files: cache first.
    e.respondWith(
      caches.match(e.request).then(
        (hit) =>
          hit ||
          fetch(e.request).then((res) => {
            if (cacheable(res)) {
              const copy = res.clone();
              void caches.open(CACHE).then((c) => c.put(e.request, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }
  if (e.request.mode === "navigate") {
    // Network first so updates arrive at once; the cached shell is the offline fallback.
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (cacheable(res) && (res.headers.get("content-type") ?? "").startsWith("text/html")) {
            const copy = res.clone();
            void caches.open(CACHE).then((c) => c.put("/", copy));
          }
          return res;
        })
        .catch(() => caches.match("/")),
    );
    return;
  }
  if (SHELL.includes(url.pathname)) {
    // Stale-while-revalidate for the small shell files.
    e.respondWith(
      caches.match(e.request).then((hit) => {
        const net = fetch(e.request)
          .then((res) => {
            if (cacheable(res)) {
              const copy = res.clone();
              void caches.open(CACHE).then((c) => c.put(e.request, copy));
            }
            return res;
          })
          .catch(() => hit);
        return hit || net;
      }),
    );
  }
});
