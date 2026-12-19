// Service worker: guarda la app en el móvil para poder abrirla sin conexión.
// Los datos de los partes NO pasan por aquí: están en IndexedDB.
const VERSION = "v4";
const CACHE = "mantenimiento-" + VERSION;
const ARCHIVOS = [
  "./", "index.html", "estilos.css", "app.js", "manifest.webmanifest",
  "icono.svg", "icono-192.png", "icono-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // La API nunca se guarda: si no hay red, la app lo gestiona y reintenta.
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // Primero la copia guardada (rápido y sin red); en segundo plano se actualiza.
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((guardado) => {
      const red = fetch(e.request).then((resp) => {
        if (resp.ok) caches.open(CACHE).then((c) => c.put(e.request, resp.clone()));
        return resp;
      }).catch(() => guardado);
      return guardado || red;
    }),
  );
});
