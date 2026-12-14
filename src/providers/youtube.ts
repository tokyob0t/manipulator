import type { BrowserDriver } from "../browser/driver";
import type { ProviderId, QueueItem, SearchResult } from "../shared/types";
import { sleep } from "../util";
import type { Provider, ProviderProbe } from "./types";
import { youtubeSearch } from "./youtube-search";

const HOSTS = ["youtube.com", "music.youtube.com", "youtu.be", "m.youtube.com"];

export function isYouTubeUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return HOSTS.includes(host);
  } catch {
    return false;
  }
}

export function youtubeVideoId(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.replace(/^www\./, "") === "youtu.be") {
      return parsed.pathname.slice(1).split("/")[0] || null;
    }
    const v = parsed.searchParams.get("v");
    if (v) return v;
    const shorts = parsed.pathname.match(/\/shorts\/([\w-]+)/);
    return shorts?.[1] ?? null;
  } catch {
    return null;
  }
}

export function normalizeYouTubeUrl(url: string): string {
  const id = youtubeVideoId(url);
  if (!id) return url;
  const music = /music\.youtube\.com/.test(url);
  return music
    ? `https://music.youtube.com/watch?v=${id}`
    : `https://www.youtube.com/watch?v=${id}`;
}

/**
 * La API del reproductor de YouTube vive en #movie_player y es la unica forma
 * fiable de controlar volumen/seek: si tocamos el <video> directamente, el
 * player reescribe el volumen con su propio estado.
 */
const PLAYER_PROBE = `(() => {
  const player = document.querySelector("#movie_player");
  if (!player || typeof player.getPlayerState !== "function") return null;
  const state = player.getPlayerState();
  const duration = player.getDuration();
  if (!(duration > 0)) return null;
  return {
    positionSec: player.getCurrentTime() || 0,
    durationSec: duration,
    // 3 = buffering, 5 = cued: no son pausa real (evita auto-avance y botones falsos).
    paused: state === 2 || state === 5,
    ended: state === 0,
    volume: typeof player.getVolume === "function" ? player.getVolume() / 100 : 1,
    muted: typeof player.isMuted === "function" ? player.isMuted() : false,
    title: document.title || null,
    origin: location.href,
    ad: !!document.querySelector("#movie_player.ad-showing"),
  };
})()`;

function playerCall(body: string): string {
  return `(() => {
    const player = document.querySelector("#movie_player");
    if (!player || typeof player.getPlayerState !== "function") return null;
    ${body}
  })()`;
}

export class YouTubeProvider implements Provider {
  readonly id: ProviderId = "youtube";
  readonly usesAdBlocking = false;
  readonly controlsVolume = true;

  matches(url: string): boolean {
    return isYouTubeUrl(url);
  }

  async open(driver: BrowserDriver, item: QueueItem): Promise<void> {
    await driver.open(normalizeYouTubeUrl(item.url));

    const hasVideo = await driver.waitForSelector("#movie_player, video", 25_000);
    if (!hasVideo) throw new Error("YouTube no mostro un reproductor");

    await this.waitUntilReady(driver);
    await this.skipAd(driver);

    const probe = await this.probe(driver, item);
    if (probe?.paused && !probe.ad) {
      await this.setPaused(driver, false);
      await sleep(500);
      const retry = await this.probe(driver, item);
      if (retry?.paused) await driver.clickSelector(".ytp-play-button");
    }
  }

  private async waitUntilReady(driver: BrowserDriver): Promise<void> {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const probe = (await driver.evalMain(PLAYER_PROBE)) as ProviderProbe | null;
      if (probe && probe.durationSec > 0) return;
      await sleep(300);
    }
  }

  async probe(driver: BrowserDriver, _item: QueueItem): Promise<ProviderProbe | null> {
    const fromPlayer = (await driver.evalMain(PLAYER_PROBE)) as ProviderProbe | null;
    if (fromPlayer) return fromPlayer;

    // YouTube Music y variantes sin #movie_player.
    const media = await driver.probeMedia();
    return media ? { ...media, ad: false } : null;
  }

  async skipAd(driver: BrowserDriver): Promise<void> {
    await driver.clickSelector(".ytp-skip-ad-button");
    await driver.clickSelector(".ytp-ad-skip-button-modern");
    await driver.clickSelector(".ytp-ad-skip-button");
  }

  async setPaused(driver: BrowserDriver, paused: boolean): Promise<void> {
    const handled = await driver.evalMain(
      playerCall(paused ? "player.pauseVideo(); return true;" : "player.playVideo(); return true;"),
    );
    if (handled === true) return;

    await driver.setPaused(paused);
    await sleep(250);
    const probe = await driver.probeMedia();
    if (probe && probe.paused !== paused) {
      await driver.clickSelector(".ytp-play-button");
    }
  }

  async seek(driver: BrowserDriver, seconds: number): Promise<void> {
    const handled = await driver.evalMain(
      playerCall(`player.seekTo(${Math.max(0, seconds)}, true); return true;`),
    );
    if (handled === true) return;
    await driver.seek(seconds);
  }

  async setVolume(driver: BrowserDriver, value: number): Promise<void> {
    const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
    const handled = await driver.evalMain(
      playerCall(
        `player.setVolume(${percent}); if (typeof player.unMute === "function") player.unMute(); return true;`,
      ),
    );
    if (handled === true) return;
    await driver.setVolume(value);
  }

  isStillOnItem(driver: BrowserDriver, item: QueueItem): boolean {
    const expected = youtubeVideoId(item.url);
    if (!expected) return true;
    const current = youtubeVideoId(driver.currentUrl() ?? "");
    return expected === current;
  }

  async search(query: string): Promise<SearchResult[]> {
    return youtubeSearch(query);
  }
}
