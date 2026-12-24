// Service worker mínimo: red primero para la app (siempre la versión más nueva), caché solo como respaldo sin conexión.
// Nunca guarda /api: los datos financieros no se cachean en el dispositivo.
const CACHE = "mt-shell-v11";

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

// ---------- Recordatorios de cobros ----------
// El aviso llega vacío (sin datos en el servicio de push): el texto se pide a la app con la sesión del dispositivo.
self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    let n = { title: "Money Tracker", body: "Tienes cobros cerca. Toca para verlos.", url: "/plan" };
    try {
      const r = await fetch("/api/reminders", { credentials: "same-origin" });
      if (r.ok) n = { ...n, ...(await r.json()) };
    } catch {}
    await self.registration.showNotification(n.title, {
      body: n.body, tag: n.url.startsWith("/pagos") ? "pagos" : "cobros", renotify: true, icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", data: { url: n.url },
    });
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url ?? "/plan", self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = all.find((c) => c.url.startsWith(self.location.origin));
    if (open) { await open.focus(); return open.navigate(url).catch(() => {}); }
    return self.clients.openWindow(url);
  })());
});
