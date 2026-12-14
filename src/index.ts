import ui from "../web/index.html";
import { createApi } from "./api";
import { isAuthorizedHeaders } from "./auth";
import { ChromiumCdpDriver } from "./browser/chromium";
import { config, paths } from "./config";
import { Store } from "./db";
import { Engine } from "./engine";
import { lanAddress } from "./lan";
import { createPlatform } from "./platform";
import { log } from "./util";
import { Hub } from "./ws";
import { handleClientMessage } from "./ws-handlers";

const store = new Store(paths.db);
const driver = new ChromiumCdpDriver();
const hub = new Hub();
const engine = new Engine({ store, driver, hub });
const lan = lanAddress();
const publicUrl = `http://${lan.ip}:${config.port}`;
const api = createApi({ engine, driver, store, publicUrl });

const MANIFEST = {
  name: "Manipulator",
  short_name: "Manipulator",
  description: "Mando remoto para el navegador del salon",
  start_url: "/",
  scope: "/",
  display: "standalone",
  orientation: "portrait",
  background_color: "#0b0f14",
  theme_color: "#0b0f14",
  icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }],
};

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192">
  <rect width="192" height="192" rx="40" fill="#0b0f14"/>
  <circle cx="96" cy="96" r="54" fill="none" stroke="#38bdf8" stroke-width="8"/>
  <path d="M84 72l38 24-38 24z" fill="#38bdf8"/>
  <circle cx="96" cy="96" r="72" fill="none" stroke="#1e293b" stroke-width="4"/>
</svg>`;

const SERVICE_WORKER = `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});`;

const server = Bun.serve({
  port: config.port,
  hostname: config.host,
  development: process.env.NODE_ENV !== "production",
  routes: {
    "/": ui,
    "/ws": (request, srv) => {
      if (!isAuthorizedHeaders(request.headers)) {
        return new Response("unauthorized", { status: 401 });
      }
      const upgraded = srv.upgrade(request);
      return upgraded ? undefined : new Response("upgrade failed", { status: 400 });
    },
    "/manifest.webmanifest": () =>
      new Response(JSON.stringify(MANIFEST), {
        headers: { "content-type": "application/manifest+json; charset=utf-8" },
      }),
    "/sw.js": () =>
      new Response(SERVICE_WORKER, {
        headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" },
      }),
    "/icon.svg": () =>
      new Response(ICON, {
        headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "public, max-age=86400" },
      }),
  },
  fetch: (request) => api.fetch(request),
  websocket: {
    open(socket) {
      hub.add(socket);
      engine.setMirrorClients(hub.size);
      socket.send(JSON.stringify({ type: "state", state: engine.snapshot() }));
    },
    message(socket, raw) {
      const text = typeof raw === "string" ? raw : raw.toString();
      void handleClientMessage(text, { engine, driver }).catch((error) => {
        log("ws", "error procesando mensaje:", error);
      });
    },
    close(socket) {
      hub.remove(socket);
      engine.setMirrorClients(hub.size);
      if (hub.size === 0) void engine.stopMirror();
    },
    idleTimeout: 120,
    maxPayloadLength: 4 * 1024 * 1024,
  },
});

const platform = createPlatform();
void platform.inhibitSleep(true);
engine.start();

log("server", `escuchando en http://${config.host}:${config.port}`);
log("server", `remoto: ${publicUrl}  |  host: ${publicUrl}/?host=1`);

let shuttingDown = false;

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log("server", "cerrando (Chrome sigue abierto para no cortar la reproduccion)");
  engine.stop();
  platform.dispose();
  await driver.dispose();
  server.stop(true);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
process.on("unhandledRejection", (reason) => log("server", "promesa rechazada:", reason));
