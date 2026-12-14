import { join, resolve } from "node:path";
import { appDataDir, isCompiled } from "./runtime";

export type BrowserChoice = "auto" | "chrome" | "edge" | "brave" | "vivaldi" | "chromium";

function env(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : value;
}

function num(name: string, fallback: number): number {
  const value = env(name);
  const parsed = value === undefined ? Number.NaN : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const value = env(name);
  if (value === undefined) return fallback;
  return value !== "0" && value.toLowerCase() !== "false";
}

const root = resolve(import.meta.dir, "..");
const compiled = isCompiled();

export const config = {
  root,
  compiled,
  port: num("MANIPULATOR_PORT", 8787),
  host: env("MANIPULATOR_HOST") ?? "0.0.0.0",
  pin: env("MANIPULATOR_PIN") ?? null,
  dataDir:
    env("MANIPULATOR_DATA_DIR") ?? (compiled ? appDataDir() : join(root, ".manipulator")),
  browser: (env("MANIPULATOR_BROWSER") ?? "auto") as BrowserChoice,
  chromeBin: env("MANIPULATOR_CHROME_BIN") ?? null,
  cdpPort: num("MANIPULATOR_CDP_PORT", 9222),
  kiosk: bool("MANIPULATOR_KIOSK", true),
  windowSize: env("MANIPULATOR_WINDOW_SIZE") ?? "1600,900",
  mirrorFps: Math.min(30, Math.max(1, num("MANIPULATOR_MIRROR_FPS", 10))),
  mirrorQuality: Math.min(90, Math.max(20, num("MANIPULATOR_MIRROR_QUALITY", 55))),
  mirrorWidth: Math.min(1920, Math.max(320, num("MANIPULATOR_MIRROR_WIDTH", 1024))),
  autoClosePopups: bool("MANIPULATOR_POPUPS", true),
  adblock: bool("MANIPULATOR_ADBLOCK", true),
  idleHomeMs: num("MANIPULATOR_IDLE_HOME_MS", 0),
};

export const paths = {
  profile: join(config.dataDir, "profile"),
  db: join(config.dataDir, "manipulator.db"),
  migrations: join(root, "drizzle"),
  adblockCache: join(config.dataDir, "adblocker.bin"),
};

export function localBaseUrl(): string {
  return `http://127.0.0.1:${config.port}`;
}

export function hostPageUrl(): string {
  return `${localBaseUrl()}/?host=1`;
}
