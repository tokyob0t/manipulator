import { existsSync } from "node:fs";
import type { BrowserChoice } from "../config";
import { config } from "../config";

export interface BrowserInstall {
  name: string;
  path: string;
  branded: boolean;
}

type Choice = Exclude<BrowserChoice, "auto">;

const paths: Record<Choice, Partial<Record<NodeJS.Platform, string[]>>> = {
  chrome: {
    darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
    win32: [
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      "%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe",
    ],
    linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/opt/google/chrome/chrome"],
  },
  edge: {
    darwin: ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
    win32: [
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      "%LOCALAPPDATA%\\Microsoft\\Edge\\Application\\msedge.exe",
    ],
    linux: ["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable"],
  },
  brave: {
    darwin: ["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"],
    win32: [
      "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
      "C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
      "%LOCALAPPDATA%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
    ],
    linux: ["/usr/bin/brave-browser", "/usr/bin/brave"],
  },
  vivaldi: {
    darwin: ["/Applications/Vivaldi.app/Contents/MacOS/Vivaldi"],
    win32: [
      "C:\\Program Files\\Vivaldi\\Application\\vivaldi.exe",
      "%LOCALAPPDATA%\\Vivaldi\\Application\\vivaldi.exe",
    ],
    linux: ["/usr/bin/vivaldi", "/usr/bin/vivaldi-stable"],
  },
  chromium: {
    darwin: ["/Applications/Chromium.app/Contents/MacOS/Chromium"],
    win32: ["C:\\Program Files\\Chromium\\Application\\chrome.exe"],
    linux: ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/lib/chromium/chromium"],
  },
};

const ORDER: Choice[] = ["chrome", "edge", "brave", "vivaldi", "chromium"];

const LABELS: Record<Choice, string> = {
  chrome: "Google Chrome",
  edge: "Microsoft Edge",
  brave: "Brave",
  vivaldi: "Vivaldi",
  chromium: "Chromium",
};

export function isAutomationBuild(path: string): boolean {
  return /chrome for testing|playwright|ms-playwright|[\\/]chromium-\d|[\\/]chrome-headless-shell/i.test(path);
}

function expandPath(candidate: string): string | null {
  if (!candidate.includes("%")) return candidate;
  const expanded = candidate.replace(/%([^%]+)%/g, (_match, name: string) => process.env[name] ?? "");
  return expanded.includes("%") || expanded.trim() === "" ? null : expanded;
}

function findFor(choice: Choice): BrowserInstall | null {
  const candidates = paths[choice][process.platform] ?? [];
  for (const candidate of candidates) {
    const path = expandPath(candidate);
    if (!path || !existsSync(path)) continue;
    return {
      name: LABELS[choice],
      path,
      branded: choice !== "chromium",
    };
  }
  return null;
}

export function resolveBrowser(choice: BrowserChoice = config.browser): BrowserInstall | null {
  if (config.chromeBin) {
    if (!existsSync(config.chromeBin)) {
      throw new Error(`MANIPULATOR_CHROME_BIN apunta a una ruta inexistente: ${config.chromeBin}`);
    }
    return { name: "custom", path: config.chromeBin, branded: true };
  }

  if (choice !== "auto") {
    const found = findFor(choice);
    if (!found) throw new Error(`No encontre el navegador "${choice}" en este sistema.`);
    return found;
  }

  for (const candidate of ORDER) {
    const found = findFor(candidate);
    if (found) return found;
    // Chromium de distro suele requerir widevine instalado aparte.
    if (candidate === "chromium" && found) return found;
  }

  return null;
}

export function resolveBrowserOrThrow(choice: BrowserChoice = config.browser): BrowserInstall {
  const found = resolveBrowser(choice);
  if (!found) {
    throw new Error(
      "No hay ningun navegador Chromium compatible instalado. Instala Google Chrome o define MANIPULATOR_CHROME_BIN.",
    );
  }
  if (isAutomationBuild(found.path)) {
    throw new Error(
      `"${found.path}" es un build de automatizacion sin Widevine. Instala Google Chrome real o define MANIPULATOR_CHROME_BIN.`,
    );
  }
  return found;
}
