import type { BrowserDriver, MediaProbe } from "../browser/driver";
import type { ProviderId, QueueItem, SearchResult } from "../shared/types";

export interface ProviderProbe extends MediaProbe {
  ad: boolean;
}

export interface Provider {
  readonly id: ProviderId;
  readonly usesAdBlocking: boolean;
  /** Algunos sitios (YouTube) reescriben el volumen: el motor lo reaplica si deriva. */
  readonly controlsVolume: boolean;
  matches(url: string): boolean;
  open(driver: BrowserDriver, item: QueueItem): Promise<void>;
  probe(driver: BrowserDriver, item: QueueItem): Promise<ProviderProbe | null>;
  setPaused(driver: BrowserDriver, paused: boolean): Promise<void>;
  seek(driver: BrowserDriver, seconds: number): Promise<void>;
  setVolume(driver: BrowserDriver, value: number): Promise<void>;
  skipAd?(driver: BrowserDriver): Promise<void>;
  isStillOnItem?(driver: BrowserDriver, item: QueueItem): boolean;
  search?(query: string): Promise<SearchResult[]>;
}
