import { Hono } from "hono";
import QRCode from "qrcode";
import { grant, requireAuth, revoke, verifyPin } from "./auth";
import type { BrowserDriver } from "./browser/driver";
import type { Store } from "./db";
import type { Engine } from "./engine";
import { providerForUrl, youtubeProvider } from "./providers/registry";
import type { QueueItem, SearchResult } from "./shared/types";
import { looksLikeUrl, normalizeUrl } from "./util";

interface ApiDeps {
  engine: Engine;
  driver: BrowserDriver;
  store: Store;
  publicUrl: string;
}

export function createApi({ engine, driver, store, publicUrl }: ApiDeps) {
  const app = new Hono();

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/host", (c) => {
    const state = engine.snapshot();
    return c.json({
      ok: true,
      server: state.server,
      browser: { connected: state.browser.connected, error: state.browser.error },
      current: state.current
        ? {
            title: state.current.title,
            provider: state.current.provider,
            thumbnail: state.current.thumbnail,
          }
        : null,
      playback: state.playback,
      next: state.queue.find((item) => item.status === "queued") ?? null,
      queueSize: state.queue.filter((item) => item.status === "queued").length,
    });
  });

  app.get("/api/qr", async (c) => {
    const target = c.req.query("url") ?? publicUrl;
    const svg = await QRCode.toString(target, {
      type: "svg",
      margin: 1,
      width: 360,
      color: { dark: "#0b0f14", light: "#ffffff" },
    });
    return new Response(svg, {
      headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store" },
    });
  });

  app.post("/api/auth", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { pin?: string };
    if (!verifyPin(String(body.pin ?? ""))) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return c.json({ error: "PIN incorrecto" }, 401);
    }
    grant(c);
    return c.json({ ok: true });
  });

  app.post("/api/logout", (c) => {
    revoke(c);
    return c.json({ ok: true });
  });

  app.use("/api/*", requireAuth);

  app.get("/api/state", (c) => c.json(engine.snapshot()));

  app.get("/api/search", async (c) => {
    const query = (c.req.query("q") ?? "").trim();
    if (!query) return c.json({ results: [] as SearchResult[] });

    if (looksLikeUrl(query)) {
      const url = normalizeUrl(query);
      if (!url) return c.json({ error: "URL invalida" }, 400);
      const provider = providerForUrl(url);
      return c.json({
        results: [
          {
            provider: provider.id,
            url,
            title: url,
            subtitle: null,
            thumbnail: null,
            durationSec: null,
          } satisfies SearchResult,
        ],
      });
    }

    try {
      const results = await youtubeProvider.search(query);
      return c.json({ results });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : "Error de busqueda" }, 502);
    }
  });

  app.post("/api/queue", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      url?: string;
      query?: string;
      title?: string;
      subtitle?: string | null;
      thumbnail?: string | null;
      durationSec?: number | null;
    };

    let candidate: SearchResult | null = null;

    if (body.url) {
      const url = normalizeUrl(body.url);
      if (!url) return c.json({ error: "URL invalida" }, 400);
      candidate = {
        provider: providerForUrl(url).id,
        url,
        title: body.title ?? url,
        subtitle: body.subtitle ?? null,
        thumbnail: body.thumbnail ?? null,
        durationSec: body.durationSec ?? null,
      };
    } else if (body.query) {
      try {
        const results = await youtubeProvider.search(body.query);
        candidate = results[0] ?? null;
      } catch (error) {
        return c.json({ error: error instanceof Error ? error.message : "Error de busqueda" }, 502);
      }
      if (!candidate) return c.json({ error: "Sin resultados" }, 404);
    } else {
      return c.json({ error: "Falta url o query" }, 400);
    }

    const item = await engine.enqueue(candidate);
    return c.json({ item });
  });

  app.delete("/api/queue/:id", (c) => {
    const removed = store.remove(c.req.param("id"));
    engine.broadcast();
    return c.json({ removed });
  });

  app.post("/api/queue/clear", (c) => {
    store.clearQueue();
    engine.broadcast();
    return c.json({ ok: true });
  });

  app.post("/api/queue/:id/play", async (c) => {
    await engine.playById(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.post("/api/control", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      action?: string;
      value?: number;
      url?: string;
    };

    try {
      switch (body.action) {
        case "toggle":
          await engine.toggle();
          break;
        case "pause":
          await engine.pause();
          break;
        case "resume":
          await engine.resume();
          break;
        case "next":
          await engine.next();
          break;
        case "seek":
          await engine.seek(Number(body.value ?? 0));
          break;
        case "volume":
          await engine.setVolume(Number(body.value ?? 0.8));
          break;
        case "home":
          await engine.goHome();
          break;
        case "open": {
          const url = normalizeUrl(String(body.url ?? ""));
          if (!url) return c.json({ error: "URL invalida" }, 400);
          await engine.openUrl(url);
          break;
        }
        case "back":
          await driver.goBack();
          engine.broadcast();
          break;
        case "forward":
          await driver.goForward();
          engine.broadcast();
          break;
        case "reload":
          await driver.reload();
          engine.broadcast();
          break;
        case "close-popups":
          return c.json({ closed: await driver.closePopups() });
        default:
          return c.json({ error: `Accion desconocida: ${body.action}` }, 400);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Error del navegador";
      return c.json({ error: message }, 500);
    }

    return c.json({ ok: true });
  });

  app.post("/api/mirror/start", async (c) => {
    await engine.startMirror();
    return c.json({ ok: true });
  });

  app.post("/api/mirror/stop", async (c) => {
    await engine.stopMirror();
    return c.json({ ok: true });
  });

  app.post("/api/browser/restart", async (c) => {
    await driver.dispose();
    try {
      await driver.ensure();
      engine.broadcast();
      return c.json({ ok: true });
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : "Error" }, 500);
    }
  });

  return app;
}
