export type ProviderId = "youtube" | "spotify" | "generic";

export type ItemStatus = "queued" | "playing" | "paused" | "done" | "error";

export interface QueueItem {
  id: string;
  provider: ProviderId;
  url: string;
  title: string;
  subtitle: string | null;
  thumbnail: string | null;
  durationSec: number | null;
  status: ItemStatus;
  positionSec: number;
  sort: number;
  addedAt: number;
  error: string | null;
}

export interface SearchResult {
  provider: ProviderId;
  url: string;
  title: string;
  subtitle: string | null;
  thumbnail: string | null;
  durationSec: number | null;
}

export interface PlaybackSnapshot {
  positionSec: number;
  durationSec: number;
  paused: boolean;
  ended: boolean;
  ad: boolean;
  volume: number;
  title: string | null;
}

export interface StateSnapshot {
  server: {
    ip: string;
    port: number;
    url: string;
    pinRequired: boolean;
    startedAt: number;
  };
  browser: {
    name: string | null;
    connected: boolean;
    url: string | null;
    popupsClosed: number;
    error: string | null;
  };
  queue: QueueItem[];
  current: QueueItem | null;
  playback: PlaybackSnapshot | null;
  mirror: {
    active: boolean;
    clients: number;
  };
  volume: number;
}

export type ClientMessage =
  | { type: "mirror:start" }
  | { type: "mirror:stop" }
  | { type: "input:click"; x: number; y: number; button?: "left" | "right" }
  | { type: "input:wheel"; dy: number; x?: number; y?: number }
  | { type: "input:text"; text: string }
  | { type: "input:key"; key: string }
  | { type: "nav"; action: "back" | "forward" | "reload" | "home" }
  | { type: "open"; url: string };

export type ServerMessage =
  | { type: "state"; state: StateSnapshot }
  | { type: "frame"; data: string }
  | { type: "frame:size"; width: number; height: number }
  | { type: "notice"; level: "info" | "error"; message: string };
