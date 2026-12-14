import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import puppeteer, {
  type Browser,
  type CDPSession,
  type HTTPRequest,
  type Page,
} from "puppeteer-core";
import { config, hostPageUrl, paths } from "../config";
import { log, sleep } from "../util";
import { AdBlocker } from "./adblock";
import type { BrowserDriver, DriverCapabilities, MediaProbe } from "./driver";
import { resolveBrowser, resolveBrowserOrThrow } from "./resolve";

const MEDIA_PROBE = `(() => {
  const nodes = Array.from(document.querySelectorAll("video,audio"));
  if (nodes.length === 0) return null;
  const usable = nodes.filter((el) => el.duration > 0 || el.currentTime > 0);
  if (usable.length === 0) return null;
  usable.sort((a, b) => (Number(a.paused) - Number(b.paused)) || (b.duration - a.duration));
  const el = usable[0];
  return {
    positionSec: Number.isFinite(el.currentTime) ? el.currentTime : 0,
    durationSec: Number.isFinite(el.duration) ? el.duration : 0,
    paused: el.paused,
    ended: el.ended,
    volume: el.volume,
    muted: el.muted,
    title: document.title || null,
    origin: location.href,
  };
})()`;

const NUISANCE_GUARD = `(() => {
  const allowed = /(^|\\.)(youtube\\.com|spotify\\.com|127\\.0\\.0\\.1|localhost)$/;
  const host = location.hostname.replace(/^www\\./, "");
  if (allowed.test(host)) return;
  try { window.open = () => null; } catch {}
  try { window.alert = () => undefined; } catch {}
  try { window.confirm = () => true; } catch {}
  try { window.prompt = () => null; } catch {}
})();`;

const ALLOWED_HOSTS = [
  "youtube.com",
  "music.youtube.com",
  "open.spotify.com",
  "accounts.spotify.com",
  "127.0.0.1",
  "localhost",
];

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

export class ChromiumCdpDriver implements BrowserDriver {
  readonly capabilities: DriverCapabilities = {
    screencast: "push",
    frameEvaluate: true,
    popupIntercept: true,
    networkBlock: true,
    reconnect: true,
  };

  name = "chromium";
  connected = false;
  lastError: string | null = null;
  popupsClosed = 0;

  private lastUrl: string | null = null;
  private browser: Browser | null = null;
  private page: Page | null = null;
  private mirrorSession: CDPSession | null = null;
  private mirroredPage: Page | null = null;
  private frameInterval = 1000 / config.mirrorFps;
  private lastFrameAt = 0;
  private guardInstalled = false;
  private readonly adBlocker = new AdBlocker(paths.adblockCache);
  private adBlockPage: Page | null = null;
  private adBlockHandler: ((request: HTTPRequest) => void) | null = null;
  private cosmeticsHandler: (() => void) | null = null;

  private get browserUrl(): string {
    return `http://127.0.0.1:${config.cdpPort}`;
  }

  async ensure(): Promise<void> {
    if (this.browser?.connected) {
      if (this.pageUsable()) return;
      // Chrome sigue vivo pero la ventana se cerro (popup, crash del tab):
      // reenganchamos a lo que haya o abrimos una pagina nueva.
      await this.attachPage();
      if (this.pageUsable()) return;
    }

    if (!existsSync(paths.profile)) {
      const { mkdirSync } = await import("node:fs");
      mkdirSync(paths.profile, { recursive: true });
    }

    if (await this.cdpAlive()) {
      await this.connect();
      return;
    }

    if (existsSync(`${paths.profile}/SingletonLock`)) {
      throw new Error(
        "El perfil de manipulator esta bloqueado por otra instancia de Chrome. Cierrala y vuelve a intentarlo.",
      );
    }

    await this.launch();
    await this.connect();
  }

  private async cdpAlive(): Promise<boolean> {
    try {
      const response = await fetch(`${this.browserUrl}/json/version`, {
        signal: AbortSignal.timeout(750),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  private async launch(): Promise<void> {
    const install = resolveBrowserOrThrow();
    this.name = install.name;

    const args = [
      `--user-data-dir=${paths.profile}`,
      `--remote-debugging-port=${config.cdpPort}`,
      "--remote-debugging-address=127.0.0.1",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-session-crashed-bubble",
      "--disable-features=Translate,MediaRouter,OptimizationHints",
      "--autoplay-policy=no-user-gesture-required",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      `--window-size=${config.windowSize}`,
    ];

    if (config.kiosk) {
      args.push(`--app=${hostPageUrl()}`, "--start-fullscreen");
    } else {
      args.push(hostPageUrl());
    }

    log("browser", `lanzando ${install.name} -> ${hostPageUrl()}`);
    const child = spawn(install.path, args, { detached: true, stdio: "ignore", windowsHide: true });
    child.unref();

    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (await this.cdpAlive()) return;
      await sleep(250);
    }
    throw new Error("Chrome no abrio el puerto de depuracion CDP a tiempo.");
  }

  private async connect(): Promise<void> {
    log("browser", `conectando a ${this.browserUrl}`);
    this.name = resolveBrowser()?.name ?? this.name;
    this.browser = await puppeteer.connect({
      browserURL: this.browserUrl,
      defaultViewport: null,
      protocolTimeout: 180_000,
    });
    this.connected = true;
    this.lastError = null;

    this.browser.on("disconnected", () => {
      this.connected = false;
      this.browser = null;
      this.page = null;
      this.adBlockPage = null;
      this.adBlockHandler = null;
      this.cosmeticsHandler = null;
      log("browser", "desconectado");
    });

    this.browser.on("targetcreated", (target) => {
      void this.handleTarget(target);
    });

    await this.attachPage();
  }
  private async attachPage(): Promise<void> {
    if (!this.browser) throw new Error("Sin navegador");
    const pages = (await this.browser.pages()).filter((page) => !page.isClosed());
    const main =
      (this.lastUrl ? pages.find((page) => page.url() === this.lastUrl) : undefined) ??
      pages.find((page) => page.url().includes("host=1")) ??
      pages.find((page) => page.url().startsWith("http://127.0.0.1")) ??
      pages[0];

    if (!main) {
      // No queda ninguna ventana: abrimos una y volvemos a la home.
      this.page = await this.browser.newPage();
      await this.page.goto(hostPageUrl(), { waitUntil: "domcontentloaded" }).catch(() => undefined);
      log("browser", "no habia paginas: abro una nueva en la home");
    } else {
      this.page = main;
    }

    this.lastUrl = this.page.url();

    if (!this.guardInstalled) {
      await this.page.evaluateOnNewDocument(NUISANCE_GUARD).catch(() => undefined);
      this.guardInstalled = true;
    }

    log("browser", `pagina lista: ${this.page.url() || "about:blank"}`);
  }

  private async handleTarget(target: import("puppeteer-core").Target): Promise<void> {
    if (target.type() !== "page") return;
    if (!config.autoClosePopups || !this.browser) return;

    const page = await target.page().catch(() => null);
    if (!page) return;
    if (page === this.page) return;

    await sleep(700);
    if (page.isClosed() || page === this.page) return;

    // Nunca cerrar la ultima ventana: dejaria el navegador sin nada que mostrar.
    const open = (await this.browser.pages().catch(() => [])).filter((p) => !p.isClosed());
    if (open.length <= 1) return;

    const url = page.url();
    if (url.startsWith("devtools://")) return;

    const host = hostOf(url);
    const allowed = host ? ALLOWED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)) : false;
    if (allowed) return;

    await page.close().catch(() => undefined);
    if (page.isClosed()) {
      this.popupsClosed += 1;
      log("browser", `popup cerrado: ${url || "about:blank"}`);
    }
  }

  private requirePage(): Page {
    if (!this.page) throw new Error("El navegador no esta conectado");
    return this.page;
  }

  async open(url: string): Promise<void> {
    await this.ensure();
    if (!this.pageUsable()) await this.attachPage();
    const page = this.requirePage();
    this.lastUrl = url;
    const sameUrl = page.url().split("#")[0] === url.split("#")[0];

    try {
      if (sameUrl) {
        await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 });
      } else {
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      }
    } catch (error) {
      // YouTube y otras SPA abortan la navegacion inicial con un redirect propio.
      const message = error instanceof Error ? error.message : String(error);
      if (!/ERR_ABORTED/.test(message)) throw error;
      log("browser", "navegacion abortada por la pagina, continuo");
      await sleep(900);
    }
  }

  currentUrl(): string | null {
    if (!this.pageUsable()) return null;
    return this.page!.url();
  }

  /**
   * Puppeteer no marca como `closed` una pagina cuyo frame se desprendio
   * (ventana cerrada por fuera, crash del tab...), y cualquier metodo lanza
   * "detached Frame". Esto lo detecta y deja el driver listo para reenganchar.
   */
  private pageUsable(): boolean {
    const page = this.page;
    if (!page) return false;
    try {
      if (page.isClosed()) {
        this.page = null;
        return false;
      }
      page.url();
      page.frames();
      return true;
    } catch {
      this.page = null;
      return false;
    }
  }

  async probeMedia(): Promise<MediaProbe | null> {
    if (!this.pageUsable()) return null;
    const page = this.page!;

    const results = await Promise.all(
      page.frames().map(async (frame) => {
        try {
          return (await frame.evaluate(MEDIA_PROBE)) as MediaProbe | null;
        } catch {
          return null;
        }
      }),
    );

    const valid = results.filter((probe): probe is MediaProbe => probe !== null);
    if (valid.length === 0) return null;

    valid.sort(
      (a, b) =>
        Number(a.paused) - Number(b.paused) ||
        Number(a.ended) - Number(b.ended) ||
        b.durationSec - a.durationSec,
    );
    return valid[0];
  }

  async evalAll(expression: string): Promise<unknown[]> {
    if (!this.pageUsable()) return [];
    const page = this.page!;
    return Promise.all(
      page.frames().map(async (frame) => {
        try {
          return await frame.evaluate(expression);
        } catch {
          return null;
        }
      }),
    );
  }

  async evalMain(expression: string): Promise<unknown> {
    if (!this.pageUsable()) return null;
    try {
      return await this.page!.evaluate(expression);
    } catch {
      return null;
    }
  }

  async setPaused(paused: boolean): Promise<void> {
    await this.evalAll(
      `(() => { let n = 0; for (const el of document.querySelectorAll("video,audio")) {
        try { ${paused ? "el.pause()" : "el.play().catch(() => {})"}; n += 1 } catch {}
      } return n })()`,
    );
  }

  async seek(seconds: number): Promise<void> {
    await this.evalAll(
      `(() => { let n = 0; for (const el of document.querySelectorAll("video,audio")) {
        try { if (el.duration > 0) { el.currentTime = Math.min(${seconds}, el.duration - 0.5); n += 1 } } catch {}
      } return n })()`,
    );
  }

  async setVolume(value: number): Promise<void> {
    const volume = Math.min(1, Math.max(0, value));
    await this.evalAll(
      `(() => { for (const el of document.querySelectorAll("video,audio")) { el.volume = ${volume}; el.muted = false } return true })()`,
    );
  }

  async click(x: number, y: number, button: "left" | "right" = "left"): Promise<void> {
    const page = this.requirePage();
    await page.mouse.click(x, y, { button });
  }

  async wheel(x: number, y: number, deltaY: number): Promise<void> {
    const page = this.requirePage();
    await page.mouse.move(x, y);
    await page.mouse.wheel({ deltaY });
  }

  async type(text: string): Promise<void> {
    await this.requirePage().keyboard.type(text, { delay: 12 });
  }

  async press(key: string): Promise<void> {
    await this.requirePage().keyboard.press(key as never);
  }

  async clickSelector(selector: string): Promise<boolean> {
    try {
      await this.requirePage().click(selector);
      return true;
    } catch {
      return false;
    }
  }

  async waitForSelector(selector: string, timeoutMs: number): Promise<boolean> {
    try {
      await this.requirePage().waitForSelector(selector, { timeout: timeoutMs });
      return true;
    } catch {
      return false;
    }
  }

  async viewport(): Promise<{ width: number; height: number }> {
    try {
      const size = (await this.requirePage().evaluate("({ width: innerWidth, height: innerHeight })")) as {
        width: number;
        height: number;
      };
      return size;
    } catch {
      return { width: 1600, height: 900 };
    }
  }

  async goBack(): Promise<void> {
    await this.requirePage().goBack({ timeout: 20_000 }).catch(() => undefined);
  }

  async goForward(): Promise<void> {
    await this.requirePage().goForward({ timeout: 20_000 }).catch(() => undefined);
  }

  async reload(): Promise<void> {
    await this.requirePage().reload({ timeout: 30_000 }).catch(() => undefined);
  }

  async setAdBlocking(enabled: boolean): Promise<void> {
    if (!this.pageUsable()) return;
    const page = this.page!;

    const wanted = enabled && config.adblock;
    if (this.adBlockPage !== page) await this.disableAdBlocking();

    if (wanted && this.adBlockHandler === null) await this.enableAdBlocking(page);
    else if (!wanted && this.adBlockHandler !== null) await this.disableAdBlocking();
  }

  private async enableAdBlocking(page: Page): Promise<void> {
    const engine = await this.adBlocker.load();
    if (!engine) {
      log("adblock", "sin listas: solo quedan el cierre de popups y el guard de JS");
      return;
    }

    const handler = (request: HTTPRequest) => {
      try {
        if (request.isInterceptResolutionHandled()) return;
        const sourceUrl = request.frame()?.url() || page.url() || "";
        if (this.adBlocker.shouldBlock(request.url(), sourceUrl, request.resourceType())) {
          void request.abort("blockedbyclient").catch(() => undefined);
          return;
        }
      } catch {
        // ante cualquier duda, la peticion pasa
      }
      void request.continue().catch(() => undefined);
    };

    await page.setRequestInterception(true);
    page.on("request", handler);

    const injectCosmetics = () => {
      const { styles, scripts } = this.adBlocker.cosmetics(page.url());
      if (styles) void page.addStyleTag({ content: styles }).catch(() => undefined);
      for (const script of scripts) {
        void page.addScriptTag({ content: script }).catch(() => undefined);
      }
    };
    page.on("domcontentloaded", injectCosmetics);

    this.adBlockPage = page;
    this.adBlockHandler = handler;
    this.cosmeticsHandler = injectCosmetics;
    log("adblock", "bloqueo activo");
  }

  private async disableAdBlocking(): Promise<void> {
    const page = this.adBlockPage;
    const handler = this.adBlockHandler;
    const cosmetics = this.cosmeticsHandler;
    this.adBlockPage = null;
    this.adBlockHandler = null;
    this.cosmeticsHandler = null;

    if (!page) return;
    if (handler) page.off("request", handler);
    if (cosmetics) page.off("domcontentloaded", cosmetics);
    await page.setRequestInterception(false).catch(() => undefined);
    log("adblock", "bloqueo desactivado");
  }

  async startMirror(onFrame: (jpeg: Buffer) => void): Promise<void> {
    const page = this.requirePage();
    if (this.mirrorSession && this.mirroredPage === page) return;

    await this.stopMirror();

    const session = await page.createCDPSession();
    this.mirrorSession = session;
    this.mirroredPage = page;

    await session.send("Page.enable");

    session.on("Page.screencastFrame", (event: any) => {
      void session
        .send("Page.screencastFrameAck", { sessionId: event.sessionId })
        .catch(() => undefined);

      const now = Date.now();
      if (now - this.lastFrameAt < this.frameInterval) return;
      this.lastFrameAt = now;

      try {
        onFrame(Buffer.from(event.data, "base64"));
      } catch (error) {
        log("mirror", "frame descartado:", error);
      }
    });

    await session.send("Page.startScreencast", {
      format: "jpeg",
      quality: config.mirrorQuality,
      maxWidth: config.mirrorWidth,
      maxHeight: Math.round((config.mirrorWidth * 9) / 16),
      everyNthFrame: 1,
    });

    log("mirror", "screencast iniciado");
  }

  async stopMirror(): Promise<void> {
    const session = this.mirrorSession;
    this.mirrorSession = null;
    this.mirroredPage = null;
    if (!session) return;
    try {
      await session.send("Page.stopScreencast");
    } catch {}
    try {
      await session.detach();
    } catch {}
    log("mirror", "screencast detenido");
  }

  async closePopups(): Promise<number> {
    if (!this.browser) return 0;
    const pages = await this.browser.pages();
    let closed = 0;
    for (const page of pages) {
      if (page === this.page) continue;
      await page.close().catch(() => undefined);
      if (page.isClosed()) closed += 1;
    }
    this.popupsClosed += closed;
    return closed;
  }

  async dispose(): Promise<void> {
    await this.stopMirror();
    await this.disableAdBlocking();
    this.browser?.disconnect();
    this.browser = null;
    this.page = null;
    this.connected = false;
  }
}
