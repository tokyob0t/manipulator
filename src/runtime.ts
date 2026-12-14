import { homedir } from "node:os";
import { join } from "node:path";

/** Bun marca los ejecutables compilados con un sistema de archivos virtual `$bunfs`. */
export function isCompiled(): boolean {
  return import.meta.dir.includes("$bunfs");
}

/**
 * Carpeta de datos por usuario. El binario puede vivir en `/usr/local/bin` o en
 * `Program Files`, asi que nunca se escribe junto al ejecutable.
 */
export function appDataDir(): string {
  switch (process.platform) {
    case "darwin":
      return join(homedir(), "Library", "Application Support", "Manipulator");
    case "win32":
      return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Manipulator");
    default:
      return join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "manipulator");
  }
}
