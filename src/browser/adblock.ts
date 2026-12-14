import { FiltersEngine, Request } from "@ghostery/adblocker";
import { autoRemoveScript } from "@ghostery/adblocker-content";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { parse } from "tldts-experimental";
import { errorMessage, log } from "../util";

/** Las listas se refrescan solas cada semana. */
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface CosmeticPayload {
  styles: string;
  scripts: string[];
}

const EMPTY: CosmeticPayload = { styles: "", scripts: [] };

/**
 * Bloqueador real (motor de Ghostery, el mismo que usa su extension): entiende
 * las listas de uBlock Origin / EasyList y bloquea peticiones sin instalar
 * ninguna extension en el navegador.
 *
 * Se carga de forma perezosa la primera vez que hace falta, porque descargar y
 * compilar las listas tarda un par de segundos.
 */
export class AdBlocker {
  private engine: FiltersEngine | null = null;
  private loading: Promise<FiltersEngine | null> | null = null;
  private failed = false;

  constructor(private readonly cachePath: string) {}

  get ready(): boolean {
    return this.engine !== null;
  }

  async load(): Promise<FiltersEngine | null> {
    if (this.engine) return this.engine;
    if (this.failed) return null;
    this.loading ??= this.readOrDownload();
    return this.loading;
  }

  /** Decide si una peticion de la pagina se aborta antes de salir a la red. */
  shouldBlock(url: string, sourceUrl: string, type: string): boolean {
    const engine = this.engine;
    if (!engine) return false;
    if (!/^https?:/i.test(url)) return false;

    try {
      const request = Request.fromRawDetails({
        requestId: `${type}-${url}-${sourceUrl}`,
        url,
        sourceUrl,
        type: type as never,
      });
      // La navegacion principal nunca se bloquea: queremos ver la pagina.
      if (request.isMainFrame()) return false;
      return engine.match(request).match === true;
    } catch {
      return false;
    }
  }

  /** CSS y scriptlets para ocultar huecos de anuncios y anti-adblock. */
  cosmetics(url: string): CosmeticPayload {
    const engine = this.engine;
    if (!engine) return EMPTY;

    try {
      const parsed = parse(url);
      if (!parsed.hostname) return EMPTY;

      const { active, styles, scripts } = engine.getCosmeticsFilters({
        url,
        hostname: parsed.hostname,
        domain: parsed.domain,
        getBaseRules: true,
        getInjectionRules: true,
        getExtendedRules: false,
        getRulesFromHostname: true,
        getRulesFromDOM: false,
      });

      if (active === false) return EMPTY;
      return {
        styles: styles ?? "",
        scripts: (scripts ?? []).map((script) => autoRemoveScript(script)),
      };
    } catch {
      return EMPTY;
    }
  }

  private async readOrDownload(): Promise<FiltersEngine | null> {
    const cached = this.readCache();
    if (cached) {
      this.engine = cached;
      log("adblock", "listas cargadas desde cache");
      return cached;
    }

    try {
      const engine = await FiltersEngine.fromPrebuiltAdsAndTracking(fetch);
      this.engine = engine;
      this.writeCache(engine);
      log("adblock", "listas de anuncios descargadas");
      return engine;
    } catch (error) {
      this.failed = true;
      log("adblock", "no pude cargar las listas:", errorMessage(error));
      return null;
    }
  }

  private readCache(): FiltersEngine | null {
    try {
      if (!existsSync(this.cachePath)) return null;
      if (Date.now() - statSync(this.cachePath).mtimeMs > CACHE_MAX_AGE_MS) return null;
      return FiltersEngine.deserialize(readFileSync(this.cachePath));
    } catch {
      return null;
    }
  }

  private writeCache(engine: FiltersEngine): void {
    try {
      writeFileSync(this.cachePath, engine.serialize());
    } catch (error) {
      log("adblock", "no pude guardar la cache:", errorMessage(error));
    }
  }
}
