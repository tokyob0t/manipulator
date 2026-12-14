import type { BrowserDriver } from "../browser/driver";
import type { ProviderId, QueueItem } from "../shared/types";
import { parseClock, sleep } from "../util";
import type { Provider, ProviderProbe } from "./types";

const PLAY_BUTTON = '[data-testid="control-button-playpause"]';
const COOKIE_BUTTON = "#onetrust-accept-btn-handler";

const DOM_PROBE = `(() => {
  const text = (selector) => document.querySelector(selector)?.textContent?.trim() ?? null;
  const button = document.querySelector('[data-testid="control-button-playpause"]');
  return {
    position: text('[data-testid="playback-position"]'),
    duration: text('[data-testid="playback-duration"]'),
    label: button?.getAttribute("aria-label") ?? null,
    title: document.title || null,
  };
})()`;

interface SpotifyDom {
  position: string | null;
  duration: string | null;
  label: string | null;
  title: string | null;
}

export function isSpotifyUrl(url: string): boolean {
  try {
    return new URL(url).hostname.replace(/^www\./, "") === "open.spotify.com";
  } catch {
    return false;
  }
}

export class SpotifyProvider implements Provider {
  readonly id: ProviderId = "spotify";
  readonly usesAdBlocking = false;
  readonly controlsVolume = false;

  matches(url: string): boolean {
    return isSpotifyUrl(url);
  }

  async open(driver: BrowserDriver, item: QueueItem): Promise<void> {
    await driver.open(item.url);

    const ready = await driver.waitForSelector(PLAY_BUTTON, 35_000);
    if (!ready) throw new Error("El reproductor de Spotify no cargo (revisa el inicio de sesion)");

    await driver.clickSelector(COOKIE_BUTTON);
    await sleep(1200);

    const probe = await this.probe(driver, item);
    if (probe?.paused) {
      await driver.clickSelector(PLAY_BUTTON);
      await sleep(1000);
    }
  }

  async probe(driver: BrowserDriver, _item: QueueItem): Promise<ProviderProbe | null> {
    const media = await driver.probeMedia();
    if (media && media.durationSec > 0) return { ...media, ad: false };

    const domResults = (await driver.evalAll(DOM_PROBE)) as (SpotifyDom | null)[];
    const dom = domResults.find((value): value is SpotifyDom => value !== null && value.label !== null);
    if (!dom) return null;

    const positionSec = dom.position ? parseClock(dom.position) ?? 0 : 0;
    const durationSec = dom.duration ? parseClock(dom.duration) ?? 0 : 0;
    if (durationSec <= 0) return null;

    return {
      positionSec,
      durationSec,
      paused: /play/i.test(dom.label ?? ""),
      ended: false,
      volume: 1,
      muted: false,
      title: dom.title,
      origin: "https://open.spotify.com",
      ad: false,
    };
  }

  async setPaused(driver: BrowserDriver, paused: boolean): Promise<void> {
    const probe = await driver.probeMedia();
    const domResults = (await driver.evalAll(DOM_PROBE)) as (SpotifyDom | null)[];
    const dom = domResults.find((value): value is SpotifyDom => value !== null && value.label !== null);
    const currentlyPaused = probe ? probe.paused : /play/i.test(dom?.label ?? "");
    if (currentlyPaused === paused) return;
    await driver.clickSelector(PLAY_BUTTON);
  }

  async seek(): Promise<void> {
    // La barra de progreso de Spotify no expone una API estable por CDP.
  }

  async setVolume(driver: BrowserDriver, value: number): Promise<void> {
    await driver.setVolume(value);
  }
}
