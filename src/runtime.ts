import { homedir } from "node:os";
import { join } from "node:path";

/** Bun marca los ejecutables compilados con una ruta virtual distinta por SO. */
export function isCompiled(): boolean {
  const dir = import.meta.dir.replaceAll("\\", "/").toLowerCase();
  return dir.includes("/$bunfs/") || dir.includes("/~bun/");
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
