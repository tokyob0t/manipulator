export interface MediaProbe {
  positionSec: number;
  durationSec: number;
  paused: boolean;
  ended: boolean;
  volume: number;
  muted: boolean;
  title: string | null;
  origin: string;
}

export interface DriverCapabilities {
  screencast: "push" | "poll" | "none";
  frameEvaluate: boolean;
  popupIntercept: boolean;
  networkBlock: boolean;
  reconnect: boolean;
}

export interface BrowserDriver {
  readonly name: string;
  readonly capabilities: DriverCapabilities;
  readonly connected: boolean;
  readonly lastError: string | null;
  readonly popupsClosed: number;

  ensure(): Promise<void>;
  open(url: string): Promise<void>;
  currentUrl(): string | null;

  probeMedia(): Promise<MediaProbe | null>;
  evalAll(expression: string): Promise<unknown[]>;
  evalMain(expression: string): Promise<unknown>;
  setPaused(paused: boolean): Promise<void>;
  seek(seconds: number): Promise<void>;
  setVolume(value: number): Promise<void>;

  click(x: number, y: number, button?: "left" | "right"): Promise<void>;
  wheel(x: number, y: number, deltaY: number): Promise<void>;
  type(text: string): Promise<void>;
  press(key: string): Promise<void>;
  clickSelector(selector: string): Promise<boolean>;
  waitForSelector(selector: string, timeoutMs: number): Promise<boolean>;
  viewport(): Promise<{ width: number; height: number }>;

  goBack(): Promise<void>;
  goForward(): Promise<void>;
  reload(): Promise<void>;

  setAdBlocking(enabled: boolean): Promise<void>;
  startMirror(onFrame: (jpeg: Buffer) => void): Promise<void>;
  stopMirror(): Promise<void>;
  closePopups(): Promise<number>;
  dispose(): Promise<void>;
}
