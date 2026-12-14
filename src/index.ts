import pkg from "../package.json";
import ui from "../web/index.html";
import iconFile from "../web/public/icon.svg" with { type: "file" };
import manifestFile from "../web/public/manifest.webmanifest" with { type: "file" };
import serviceWorkerFile from "../web/public/sw.js" with { type: "file" };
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

const VERSION = pkg.version;
const args = process.argv.slice(2);

if (args.includes("-v") || args.includes("--version")) {
  console.log(VERSION);
  process.exit(0);
}

if (args.includes("-h") || args.includes("--help")) {
  console.log(`manipulator ${VERSION}

Uso: manipulator [--version] [--help]

Arranca el servidor de la LAN y abre una ventana de Chrome en este equipo.
La configuracion se hace con variables MANIPULATOR_* (ver README).`);
  process.exit(0);
}

const store = new Store(paths.db);
const driver = new ChromiumCdpDriver();
const hub = new Hub();
const engine = new Engine({ store, driver, hub });
const lan = lanAddress();
const publicUrl = `http://${lan.ip}:${config.port}`;
const api = createApi({ engine, driver, store, publicUrl });

/** Sirve un asset embebido (viaja dentro del binario, no se lee del disco). */
function publicFile(file: string, contentType: string, cacheControl = "public, max-age=3600"): Response {
  return new Response(Bun.file(file), {
    headers: { "content-type": contentType, "cache-control": cacheControl },
  });
}

const server = (() => {
  try {
    return Bun.serve({
    port: config.port,
    hostname: config.host,
    // Sin esto Bun reparte el puerto entre varias instancias en macOS/Linux.
    reusePort: false,
    development: !config.compiled && process.env.NODE_ENV !== "production",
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
        publicFile(manifestFile, "application/manifest+json; charset=utf-8"),
      "/sw.js": () => publicFile(serviceWorkerFile, "text/javascript; charset=utf-8", "no-store"),
      "/icon.svg": () =>
        publicFile(iconFile, "image/svg+xml; charset=utf-8", "public, max-age=86400"),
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
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "EADDRINUSE" || /EADDRINUSE|address already in use/i.test(String(error))) {
      log(
        "server",
        `el puerto ${config.port} ya esta en uso. Cierra la otra instancia o cambia MANIPULATOR_PORT.`,
      );
      process.exit(1);
    }
    throw error;
  }
})();

const platform = createPlatform();
void platform.inhibitSleep(true);
engine.start();

log("server", `v${VERSION} | datos en ${config.dataDir}`);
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
