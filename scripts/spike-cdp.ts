/**
 * Fase 0: verifica que el navegador instalado puede hacer lo que manipulator necesita.
 *
 *   1. Existe un Chrome/Edge/... branded (con Widevine).
 *   2. El CDM de Widevine responde (Spotify, Netflix, etc.).
 *   3. Page.startScreencast entrega frames (modo espejo).
 *   4. Input.dispatchMouseEvent produce un click real (modo espejo).
 *
 * Uso: bun run spike
 */
import { spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { resolveBrowserOrThrow } from "../src/browser/resolve";
import { sleep } from "../src/util";

const PROFILE = join(import.meta.dir, "..", ".manipulator", "spike-profile");
const PORT = 9333;
const BROWSER_URL = `http://127.0.0.1:${PORT}`;

const results: Array<{ name: string; ok: boolean; detail: string }> = [];

function report(name: string, ok: boolean, detail: string): void {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}\n      ${detail}\n`);
}

async function waitForCdp(timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BROWSER_URL}/json/version`, { signal: AbortSignal.timeout(750) });
      if (response.ok) return;
    } catch {}
    await sleep(250);
  }
  throw new Error("CDP no respondio");
}

const WIDEVINE_PROBE = `(async () => {
  const config = [{
    initDataTypes: ["cenc"],
    audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }],
    videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }],
  }];
  try {
    const access = await navigator.requestMediaKeySystemAccess("com.widevine.alpha", config);
    const keys = new Set(access.getConfiguration().audioCapabilities.map((c) => c.robustness));
    return { ok: true, robustness: [...keys] };
  } catch (error) {
    return { ok: false, error: String(error && error.name ? error.name : error) };
  }
})()`;

async function main(): Promise<void> {
  let install;
  try {
    install = resolveBrowserOrThrow();
  } catch (error) {
    console.error(`\nNo puedo empezar: ${error instanceof Error ? error.message : error}\n`);
    process.exit(1);
  }

  console.log(`\nmanipulator spike\nnavegador: ${install.name}\nruta: ${install.path}\n`);
  report("navegador branded resuelto", install.branded, install.path);

  mkdirSync(PROFILE, { recursive: true });
  rmSync(`${PROFILE}/SingletonLock`, { force: true });

  const child = spawn(
    install.path,
    [
      `--user-data-dir=${PROFILE}`,
      `--remote-debugging-port=${PORT}`,
      "--remote-debugging-address=127.0.0.1",
      "--no-first-run",
      "--no-default-browser-check",
      "--autoplay-policy=no-user-gesture-required",
      "--window-size=1280,800",
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  try {
    await waitForCdp();
    const browser = await puppeteer.connect({ browserURL: BROWSER_URL, defaultViewport: null });
    const pages = await browser.pages();
    const page = pages[0] ?? (await browser.newPage());
    const version = await browser.version();
    report("conexion CDP", true, version);

    await page.goto("https://example.com", { waitUntil: "domcontentloaded", timeout: 30_000 });
    const widevine = (await page.evaluate(WIDEVINE_PROBE)) as
      | { ok: true; robustness: string[] }
      | { ok: false; error: string };
    report(
      "Widevine disponible",
      widevine.ok,
      widevine.ok ? `robustness: ${widevine.robustness.join(", ") || "default"}` : widevine.error,
    );

    const session = await page.createCDPSession();
    await session.send("Page.enable");
    const frame = await new Promise<{ ok: boolean; detail: string; bytes: number }>((resolve) => {
      const timeout = setTimeout(() => resolve({ ok: false, detail: "sin frames en 10s", bytes: 0 }), 10_000);
      session.once("Page.screencastFrame", (event: any) => {
        clearTimeout(timeout);
        void session.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => {});
        const bytes = Buffer.from(event.data, "base64").length;
        resolve({ ok: bytes > 1000, detail: `jpeg de ${Math.round(bytes / 1024)} KiB`, bytes });
      });
      void session
        .send("Page.startScreencast", { format: "jpeg", quality: 55, maxWidth: 1024, everyNthFrame: 1 })
        .catch((error) => {
          clearTimeout(timeout);
          resolve({ ok: false, detail: String(error), bytes: 0 });
        });
    });
    await session.send("Page.stopScreencast").catch(() => undefined);
    await session.detach().catch(() => undefined);
    report("screencast (espejo)", frame.ok, frame.detail);

    await page.setContent(`
      <style>html,body{margin:0;height:100%}button{width:100%;height:100%;font-size:32px}</style>
      <button id="b">CLICK</button>
      <script>document.getElementById("b").addEventListener("click", () => { document.title = "clicked" })</script>
    `);
    const size = (await page.evaluate("({ width: innerWidth, height: innerHeight })")) as {
      width: number;
      height: number;
    };
    await page.mouse.click(Math.round(size.width / 2), Math.round(size.height / 2));
    await sleep(300);
    const title = await page.title();
    report("click sintetico", title === "clicked", `document.title = "${title}"`);

    await browser.close().catch(() => undefined);
  } finally {
    child.kill();
  }

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} comprobaciones correctas`);
  if (failed.length > 0) {
    console.log(`\nFallos: ${failed.map((f) => f.name).join(", ")}`);
    process.exit(1);
  }
  console.log("\nTodo listo. Puedes arrancar la app con: bun run dev\n");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
