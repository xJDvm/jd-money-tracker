// Service worker mínimo: red primero para la app (siempre la versión más nueva), caché solo como respaldo sin conexión.
// Nunca guarda /api: los datos financieros no se cachean en el dispositivo.
const CACHE = "mt-shell-v3";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // Las navegaciones (/, /movimientos, /plan…) sirven todas el mismo index.html: se guardan bajo "/".
  const key = req.mode === "navigate" ? "/" : url.pathname;
  e.respondWith(
    fetch(req).then((res) => {
      // Solo respuestas completas del propio sitio (nada de redirecciones, errores ni respuestas parciales).
      if (res.ok && res.status === 200 && res.type === "basic" && !res.redirected) {
        const copy = res.clone();
        e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {}));
      }
      return res;
    }).catch(async () => (await caches.match(key)) ?? Response.error()),
  );
});
