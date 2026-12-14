// Service worker minimo: mantiene la PWA instalable sin cachear la app,
// para que los cambios del servidor lleguen siempre frescos al movil.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
