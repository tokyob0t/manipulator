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

const PUBLIC_DIR = new URL("../web/public/", import.meta.url);

/** Sirve un fichero de `web/public` sin incrustar el contenido en el codigo. */
function publicFile(name: string, contentType: string, cacheControl = "public, max-age=3600"): Response {
  return new Response(Bun.file(new URL(name, PUBLIC_DIR)), {
    headers: { "content-type": contentType, "cache-control": cacheControl },
  });
}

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
      publicFile("manifest.webmanifest", "application/manifest+json; charset=utf-8"),
    "/sw.js": () => publicFile("sw.js", "text/javascript; charset=utf-8", "no-store"),
    "/icon.svg": () =>
      publicFile("icon.svg", "image/svg+xml; charset=utf-8", "public, max-age=86400"),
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
