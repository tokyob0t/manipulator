import type { BrowserDriver } from "../browser/driver";
import type { ProviderId, QueueItem } from "../shared/types";
import { sleep } from "../util";
import type { Provider, ProviderProbe } from "./types";

export class GenericProvider implements Provider {
  readonly id: ProviderId = "generic";
  readonly usesAdBlocking = true;
  readonly controlsVolume = true;

  matches(): boolean {
    return true;
  }

  async open(driver: BrowserDriver, item: QueueItem): Promise<void> {
    await driver.setAdBlocking(true);
    await driver.open(item.url);
    await sleep(1500);

    const probe = await driver.probeMedia();
    if (probe?.paused) {
      await driver.setPaused(false);
      await sleep(500);
      const retry = await driver.probeMedia();
      if (retry?.paused) {
        // Muchos players requieren un gesto real: click en el centro del viewport.
        const size = await driver.viewport();
        await driver.click(size.width / 2, size.height / 2);
      }
    }
  }

  async probe(driver: BrowserDriver): Promise<ProviderProbe | null> {
    const media = await driver.probeMedia();
    return media ? { ...media, ad: false } : null;
  }

  async setPaused(driver: BrowserDriver, paused: boolean): Promise<void> {
    await driver.setPaused(paused);
  }

  async seek(driver: BrowserDriver, seconds: number): Promise<void> {
    await driver.seek(seconds);
  }

  async setVolume(driver: BrowserDriver, value: number): Promise<void> {
    await driver.setVolume(value);
  }
}
