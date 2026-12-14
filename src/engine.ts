import type { BrowserDriver } from "./browser/driver";
import { config, hostPageUrl } from "./config";
import type { Store } from "./db";
import { providerForId, providerForUrl } from "./providers/registry";
import type { ProviderProbe } from "./providers/types";
import type { PlaybackSnapshot, QueueItem, SearchResult, StateSnapshot } from "./shared/types";
import { clamp, errorMessage, log, sleep } from "./util";
import type { Hub } from "./ws";
import { lanAddress } from "./lan";

interface Deps {
  store: Store;
  driver: BrowserDriver;
  hub: Hub;
}

export class Engine {
  private current: QueueItem | null = null;
  private playback: ProviderProbe | null = null;
  private volume = 0.8;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  private advancing = false;
  private endedTicks = 0;
  private movedTicks = 0;
  private noMediaTicks = 0;
  private driverError: string | null = null;
  private lastEnsureAt = 0;
  private mirrorActive = false;
  private mirrorClients = 0;
  private readonly startedAt = Date.now();
  private readonly lan = lanAddress();

  constructor(private readonly deps: Deps) {}

  start(): void {
    const stored = this.deps.store.getKV("volume");
    if (stored) this.volume = clamp(Number(stored), 0, 1);
    this.deps.store.resetRunning();
    this.timer = setInterval(() => void this.tick(), 1000);
    void this.tick();
    log("engine", "motor iniciado");
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  snapshot(): StateSnapshot {
    const queue = this.deps.store.list();
    const current = this.current ? this.deps.store.get(this.current.id) : null;
    return {
      server: {
        ip: this.lan.ip,
        port: config.port,
        url: `http://${this.lan.ip}:${config.port}`,
        pinRequired: config.pin !== null,
        startedAt: this.startedAt,
      },
      browser: {
        name: this.deps.driver.name,
        connected: this.deps.driver.connected,
        url: this.deps.driver.currentUrl(),
        popupsClosed: this.deps.driver.popupsClosed,
        error: this.driverError,
      },
      queue,
      current,
      playback: this.playbackSnapshot(),
      mirror: {
        active: this.mirrorActive,
        clients: this.mirrorClients,
      },
      volume: this.volume,
    };
  }

  private playbackSnapshot(): PlaybackSnapshot | null {
    const probe = this.playback;
    if (!probe) return null;
    return {
      positionSec: probe.positionSec,
      durationSec: probe.durationSec,
      paused: probe.paused,
      ended: probe.ended,
      ad: probe.ad,
      volume: probe.volume,
      title: probe.title,
    };
  }

  broadcast(): void {
    this.deps.hub.broadcast({ type: "state", state: this.snapshot() });
  }

  setMirrorClients(count: number): void {
    this.mirrorClients = count;
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (!this.deps.driver.connected || this.deps.driver.currentUrl() === null) {
        const now = Date.now();
        if (now - this.lastEnsureAt > 5000) {
          this.lastEnsureAt = now;
          try {
            await this.deps.driver.ensure();
            this.driverError = null;
            this.broadcast();
          } catch (error) {
            this.driverError = errorMessage(error);
            log("engine", "navegador no disponible:", this.driverError);
            this.broadcast();
          }
        }
        return;
      }

      if (this.advancing) return;

      if (!this.current) {
        const next = this.deps.store.nextQueued();
        if (next) await this.playItem(next);
        return;
      }

      await this.poll();
    } catch (error) {
      log("engine", "error en tick:", errorMessage(error));
    } finally {
      this.ticking = false;
    }
  }

  private async playItem(item: QueueItem): Promise<void> {
    this.advancing = true;
    this.current = item;
    this.playback = null;
    this.endedTicks = 0;
    this.movedTicks = 0;
    this.noMediaTicks = 0;
    this.deps.store.setStatus(item.id, "playing");

    try {
      const provider = providerForId(item.provider);
      await this.deps.driver.setAdBlocking(provider.usesAdBlocking);
      log("engine", `reproduciendo: ${item.title}`);
      await provider.open(this.deps.driver, item);
      await provider.setVolume(this.deps.driver, this.volume);
      this.deps.store.setStatus(item.id, "playing");
    } catch (error) {
      const message = errorMessage(error);
      log("engine", `no pude reproducir "${item.title}": ${message}`);
      this.deps.store.setStatus(item.id, "error", message);
      this.current = null;
      this.playback = null;
      await sleep(800);
    } finally {
      this.advancing = false;
      this.broadcast();
    }
  }

  private async poll(): Promise<void> {
    const item = this.current;
    if (!item) return;

    const provider = providerForId(item.provider);
    const probe = await provider.probe(this.deps.driver, item);
    const movedOn = provider.isStillOnItem
      ? !provider.isStillOnItem(this.deps.driver, item)
      : false;

    if (!probe) {
      this.noMediaTicks += 1;
      this.playback = null;
      this.movedTicks = movedOn ? this.movedTicks + 1 : 0;

      if (this.movedTicks >= 2) {
        log("engine", "el navegador ya no esta en el item, paso al siguiente");
        await this.finishCurrent();
      } else if (this.noMediaTicks > 45) {
        this.deps.store.setStatus(item.id, "error", "No encontre contenido reproducible en la pagina");
        this.current = null;
        this.deps.store.pruneDone();
        this.broadcast();
      }
      return;
    }

    this.noMediaTicks = 0;
    this.playback = probe;
    this.deps.store.setPosition(item.id, probe.positionSec);
    if (probe.durationSec > 0) this.deps.store.setDuration(item.id, probe.durationSec);

    if (probe.ad) {
      await provider.skipAd?.(this.deps.driver);
      this.broadcast();
      return;
    }

    const endThreshold = Math.max(probe.durationSec - 3, probe.durationSec * 0.95);
    const nearEnd = probe.durationSec > 5 && probe.positionSec >= endThreshold;

    if (provider.controlsVolume && Math.abs(probe.volume - this.volume) > 0.06) {
      await provider.setVolume(this.deps.driver, this.volume);
    }

    // Ojo: YouTube reporta state=0 de forma transitoria en los cortes de anuncios,
    // asi que `ended` solo cuenta si ademas estamos al final de la duracion.
    if (nearEnd) this.endedTicks += 1;
    else this.endedTicks = 0;

    if (movedOn) this.movedTicks += 1;
    else this.movedTicks = 0;

    if (this.endedTicks >= 2 || this.movedTicks >= 3) await this.finishCurrent();

    this.broadcast();
  }

  private async finishCurrent(): Promise<void> {
    const item = this.current;
    this.current = null;
    this.playback = null;
    this.endedTicks = 0;
    this.movedTicks = 0;
    if (item) {
      this.deps.store.setStatus(item.id, "done");
      this.deps.store.pruneDone();
      log("engine", `terminado: ${item.title}`);
    }
    this.broadcast();
  }

  async enqueue(item: SearchResult): Promise<QueueItem> {
    const created = this.deps.store.add({
      provider: item.provider,
      url: item.url,
      title: item.title,
      subtitle: item.subtitle,
      thumbnail: item.thumbnail,
      durationSec: item.durationSec,
    });
    this.broadcast();
    return created;
  }

  async playById(id: string): Promise<void> {
    const item = this.deps.store.get(id);
    if (!item) return;
    if (this.current) await this.finishCurrent();
    this.deps.store.setStatus(id, "queued");
    await this.playItem(this.deps.store.get(id)!);
    this.broadcast();
  }

  async next(): Promise<void> {
    await this.finishCurrent();
  }

  async toggle(): Promise<void> {
    const item = this.current;
    if (!item) return;
    const provider = providerForId(item.provider);
    const probe = this.playback ?? (await provider.probe(this.deps.driver, item));
    if (!probe) return;
    const paused = !probe.paused;
    await provider.setPaused(this.deps.driver, paused);
    this.deps.store.setStatus(item.id, paused ? "paused" : "playing");
    this.broadcast();
  }

  async pause(): Promise<void> {
    const item = this.current;
    if (!item) return;
    await providerForId(item.provider).setPaused(this.deps.driver, true);
    this.deps.store.setStatus(item.id, "paused");
    this.broadcast();
  }

  async resume(): Promise<void> {
    const item = this.current;
    if (!item) return;
    await providerForId(item.provider).setPaused(this.deps.driver, false);
    this.deps.store.setStatus(item.id, "playing");
    this.broadcast();
  }

  async seek(seconds: number): Promise<void> {
    const item = this.current;
    if (!item) return;
    await providerForId(item.provider).seek(this.deps.driver, Math.max(0, seconds));
    this.deps.store.setPosition(item.id, seconds);
    this.broadcast();
  }

  async setVolume(value: number): Promise<void> {
    this.volume = clamp(value, 0, 1);
    this.deps.store.setKV("volume", String(this.volume));
    const item = this.current;
    if (item) await providerForId(item.provider).setVolume(this.deps.driver, this.volume);
    this.broadcast();
  }

  async openUrl(url: string): Promise<void> {
    if (this.current) await this.finishCurrent();
    await this.deps.driver.setAdBlocking(providerForUrl(url).usesAdBlocking);
    await this.deps.driver.open(url);
    this.broadcast();
  }

  async goHome(): Promise<void> {
    if (this.current) await this.finishCurrent();
    await this.deps.driver.setAdBlocking(false);
    await this.deps.driver.open(hostPageUrl());
    this.broadcast();
  }

  async startMirror(): Promise<void> {
    if (this.mirrorActive) return;
    this.mirrorActive = true;
    try {
      await this.deps.driver.startMirror((jpeg) => {
        this.deps.hub.broadcast({ type: "frame", data: jpeg.toString("base64") });
      });
      const size = await this.deps.driver.viewport();
      this.deps.hub.broadcast({ type: "frame:size", width: size.width, height: size.height });
    } catch (error) {
      this.mirrorActive = false;
      this.deps.hub.broadcast({
        type: "notice",
        level: "error",
        message: `No pude iniciar el espejo: ${errorMessage(error)}`,
      });
    }
    this.broadcast();
  }

  async stopMirror(): Promise<void> {
    if (!this.mirrorActive) return;
    this.mirrorActive = false;
    await this.deps.driver.stopMirror();
    this.broadcast();
  }
}
