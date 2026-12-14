import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type {
  ClientMessage,
  PlaybackSnapshot,
  QueueItem,
  SearchResult,
  ServerMessage,
  StateSnapshot,
} from "../src/shared/types";

/* ------------------------------------------------------------------ */
/* transport                                                           */
/* ------------------------------------------------------------------ */

let socket: WebSocket | null = null;

function send(message: ClientMessage): void {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

class FrameBus {
  private listeners = new Set<(src: string) => void>();

  subscribe(listener: (src: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(src: string): void {
    for (const listener of this.listeners) listener(src);
  }
}

const frames = new FrameBus();

function useSocket(
  enabled: boolean,
  onState: (state: StateSnapshot) => void,
  onNotice: (level: "info" | "error", message: string) => void,
): void {
  const handlers = useRef({ onState, onNotice });
  handlers.current = { onState, onNotice };

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (disposed) return;
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${location.host}/ws`);
      socket = ws;

      ws.onmessage = (event) => {
        let message: ServerMessage;
        try {
          message = JSON.parse(String(event.data)) as ServerMessage;
        } catch {
          return;
        }
        if (message.type === "state") handlers.current.onState(message.state);
        else if (message.type === "frame") frames.emit(message.data);
        else if (message.type === "notice") handlers.current.onNotice(message.level, message.message);
      };

      ws.onclose = () => {
        if (socket === ws) socket = null;
        if (!disposed) retry = setTimeout(connect, 2000);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (retry) clearTimeout(retry);
      socket?.close();
      socket = null;
    };
  }, [enabled]);
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (response.status === 401) throw new Error("unauthorized");
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

function formatTime(seconds: number | null | undefined): string {
  const total = Math.max(0, Math.floor(seconds ?? 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/* ------------------------------------------------------------------ */
/* shared bits                                                         */
/* ------------------------------------------------------------------ */

function PinGate({ onOk }: { onOk: () => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth", { method: "POST", body: JSON.stringify({ pin }) });
      onOk();
    } catch {
      setError("PIN incorrecto");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center">
      <form className="pin card" onSubmit={submit} style={{ width: 320, maxWidth: "90vw" }}>
        <div className="brand" style={{ marginBottom: 12 }}>
          <span className="dot on" /> Manipulator
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Introduce el PIN que aparece en el navegador del host.
        </p>
        <input
          value={pin}
          onChange={(event) => setPin(event.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="PIN"
          autoFocus
        />
        {error ? (
          <p style={{ color: "var(--danger)", fontSize: 13 }}>{error}</p>
        ) : (
          <div style={{ height: 18 }} />
        )}
        <button className="accent" style={{ width: "100%" }} disabled={busy || pin.length === 0}>
          {busy ? "Comprobando…" : "Entrar"}
        </button>
      </form>
    </div>
  );
}

function SeekBar({
  position,
  duration,
  onSeek,
}: {
  position: number;
  duration: number;
  onSeek: (value: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [value, setValue] = useState(position);

  useEffect(() => {
    if (!dragging) setValue(position);
  }, [position, dragging]);

  return (
    <>
      <input
        className="range"
        type="range"
        min={0}
        max={Math.max(1, Math.floor(duration))}
        step={1}
        value={value}
        onPointerDown={() => setDragging(true)}
        onChange={(event) => setValue(Number(event.target.value))}
        onPointerUp={() => {
          setDragging(false);
          onSeek(value);
        }}
        onKeyUp={() => onSeek(value)}
      />
      <div className="time">
        <span>{formatTime(value)}</span>
        <span>{formatTime(duration)}</span>
      </div>
    </>
  );
}

function Notice({ level, message }: { level: "info" | "error"; message: string }) {
  return <div className={`notice ${level === "error" ? "error" : ""}`}>{message}</div>;
}

/* ------------------------------------------------------------------ */
/* queue tab                                                           */
/* ------------------------------------------------------------------ */

function NowPlaying({
  current,
  playback,
  volume,
}: {
  current: QueueItem | null;
  playback: PlaybackSnapshot | null;
  volume: number;
}) {
  const [localVolume, setLocalVolume] = useState(Math.round(volume * 100));

  useEffect(() => {
    setLocalVolume(Math.round(volume * 100));
  }, [volume]);

  if (!current) {
    return (
      <div className="card">
        <div className="muted" style={{ fontSize: 14 }}>
          Nada en reproduccion. Añade algo a la cola.
        </div>
      </div>
    );
  }

  const paused = playback?.paused ?? current.status === "paused";

  return (
    <div className="card">
      <div className="now">
        {current.thumbnail ? (
          <img className="thumb" src={current.thumbnail} alt="" />
        ) : (
          <div className="thumb" />
        )}
        <div style={{ minWidth: 0 }}>
          <div style={{ marginBottom: 4 }}>
            <span className="badge">{current.provider}</span>
            {playback?.ad ? <span className="badge warn">anuncio</span> : null}
            {current.status === "error" ? <span className="badge err">error</span> : null}
          </div>
          <div className="title">{current.title}</div>
          <div className="sub">
            {current.subtitle ?? (paused ? "En pausa" : "Reproduciendo")}
          </div>
        </div>
      </div>

      <div style={{ marginTop: 10 }}>
        <SeekBar
          position={playback?.positionSec ?? current.positionSec}
          duration={playback?.durationSec ?? current.durationSec ?? 0}
          onSeek={(value) => void api("/api/control", { method: "POST", body: JSON.stringify({ action: "seek", value }) })}
        />
      </div>

      <div className="controls">
        <button className="accent big" onClick={() => void api("/api/control", { method: "POST", body: JSON.stringify({ action: "toggle" }) })}>
          {paused ? "▶  Reanudar" : "❚❚  Pausa"}
        </button>
        <button className="icon" title="Siguiente" onClick={() => void api("/api/control", { method: "POST", body: JSON.stringify({ action: "next" }) })}>
          ⏭
        </button>
        <button className="icon" title="Home" onClick={() => void api("/api/control", { method: "POST", body: JSON.stringify({ action: "home" }) })}>
          ⌂
        </button>
      </div>

      <div className="volume">
        <span className="muted" style={{ fontSize: 13 }}>
          vol
        </span>
        <input
          className="range"
          type="range"
          min={0}
          max={100}
          value={localVolume}
          onChange={(event) => setLocalVolume(Number(event.target.value))}
          onPointerUp={() =>
            void api("/api/control", {
              method: "POST",
              body: JSON.stringify({ action: "volume", value: localVolume / 100 }),
            })
          }
        />
        <span className="muted" style={{ fontSize: 13, width: 34, textAlign: "right" }}>
          {localVolume}
        </span>
      </div>
    </div>
  );
}

function SearchPanel({ onAdded }: { onAdded: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const data = await api<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(query.trim())}`);
      setResults(data.results);
      if (data.results.length === 0) setError("Sin resultados");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Error de busqueda");
    } finally {
      setBusy(false);
    }
  };

  const add = async (result: SearchResult) => {
    try {
      await api("/api/queue", {
        method: "POST",
        body: JSON.stringify({
          url: result.url,
          title: result.title,
          subtitle: result.subtitle,
          thumbnail: result.thumbnail,
          durationSec: result.durationSec,
        }),
      });
      setResults((current) => current.filter((item) => item.url !== result.url));
      setQuery("");
      onAdded();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "No pude añadir");
    }
  };

  return (
    <div className="card">
      <form className="searchbar" onSubmit={search}>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar en YouTube o pegar una URL…"
          inputMode="search"
          autoCapitalize="off"
          autoCorrect="off"
        />
        <button className="accent" disabled={busy || !query.trim()}>
          {busy ? "…" : "Buscar"}
        </button>
      </form>

      {error ? (
        <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>
          {error}
        </p>
      ) : null}

      {results.length > 0 ? (
        <div className="results">
          {results.map((result) => (
            <div className="result" key={result.url} onClick={() => void add(result)}>
              {result.thumbnail ? <img className="thumb small" src={result.thumbnail} alt="" /> : <div className="thumb small" />}
              <div style={{ minWidth: 0 }}>
                <div className="title" style={{ fontSize: 14 }}>
                  {result.title}
                </div>
                <div className="sub">
                  {result.provider}
                  {result.durationSec ? ` · ${formatTime(result.durationSec)}` : ""}
                </div>
              </div>
              <span className="muted">＋</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function QueueList({ queue, currentId }: { queue: QueueItem[]; currentId: string | null }) {
  if (queue.length === 0) {
    return (
      <div className="card muted" style={{ fontSize: 14 }}>
        La cola esta vacia.
      </div>
    );
  }

  return (
    <div className="card" style={{ padding: 6 }}>
      {queue.map((item) => (
        <div className={`item ${item.id === currentId ? "playing" : ""}`} key={item.id}>
          {item.thumbnail ? (
            <img className="thumb small" src={item.thumbnail} alt="" />
          ) : (
            <div className="thumb small" />
          )}
          <div style={{ minWidth: 0 }}>
            <div className="title" style={{ fontSize: 14 }}>
              {item.title}
            </div>
            <div className="sub">
              {item.status === "error" ? item.error ?? "error" : item.provider}
              {item.durationSec ? ` · ${formatTime(item.durationSec)}` : ""}
            </div>
          </div>
          <div className="actions">
            <button
              className="icon"
              title="Reproducir ahora"
              onClick={() => void api(`/api/queue/${item.id}/play`, { method: "POST" })}
            >
              ▶
            </button>
            <button
              className="icon ghost"
              title="Quitar"
              onClick={() => void api(`/api/queue/${item.id}`, { method: "DELETE" })}
            >
              ✕
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* mirror tab                                                          */
/* ------------------------------------------------------------------ */

function MirrorPanel() {
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [hasFrame, setHasFrame] = useState(false);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ startX: number; startY: number; lastY: number; moved: number } | null>(null);

  useEffect(() => {
    const unsubscribe = frames.subscribe((src) => {
      const image = imageRef.current;
      if (!image) return;
      image.src = `data:image/jpeg;base64,${src}`;
      setHasFrame(true);
    });

    send({ type: "mirror:start" });
    return () => {
      unsubscribe();
      send({ type: "mirror:stop" });
    };
  }, []);

  const normalized = (event: React.PointerEvent | React.WheelEvent) => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  };

  const onPointerDown = (event: React.PointerEvent<HTMLImageElement>) => {
    const point = normalized(event);
    drag.current = { startX: point.x, startY: point.y, lastY: point.y, moved: 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLImageElement>) => {
    const state = drag.current;
    if (!state) return;
    const point = normalized(event);
    const delta = (point.y - state.lastY) * 900;
    state.moved += Math.abs(point.y - state.lastY) + Math.abs(point.x - state.startX);
    state.lastY = point.y;
    if (Math.abs(delta) > 2) send({ type: "input:wheel", dy: -delta, x: point.x, y: point.y });
  };

  const onPointerUp = (event: React.PointerEvent<HTMLImageElement>) => {
    const state = drag.current;
    drag.current = null;
    if (!state) return;
    if (state.moved < 0.02) {
      const point = normalized(event);
      send({ type: "input:click", x: point.x, y: point.y });
    }
  };

  const navigate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    try {
      await api("/api/control", { method: "POST", body: JSON.stringify({ action: "open", url }) });
      setUrl("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="card">
        <div className="navrow">
          <button className="icon" onClick={() => void api("/api/control", { method: "POST", body: JSON.stringify({ action: "back" }) })}>
            ←
          </button>
          <button className="icon" onClick={() => void api("/api/control", { method: "POST", body: JSON.stringify({ action: "forward" }) })}>
            →
          </button>
          <button className="icon" onClick={() => void api("/api/control", { method: "POST", body: JSON.stringify({ action: "reload" }) })}>
            ⟳
          </button>
          <button className="icon" onClick={() => void api("/api/control", { method: "POST", body: JSON.stringify({ action: "home" }) })}>
            ⌂
          </button>
          <button
            onClick={() => void api("/api/control", { method: "POST", body: JSON.stringify({ action: "close-popups" }) })}
          >
            Cerrar popups
          </button>
        </div>

        <form className="urlbar" onSubmit={navigate}>
          <input
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://…"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <button className="accent" disabled={busy || !url.trim()}>
            Ir
          </button>
        </form>

        <div className="mirror-shell">
          <img
            ref={imageRef}
            className="mirror-img"
            alt=""
            draggable={false}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onWheel={(event) => {
              event.preventDefault();
              const point = normalized(event);
              send({ type: "input:wheel", dy: event.deltaY, x: point.x, y: point.y });
            }}
            onContextMenu={(event) => event.preventDefault()}
          />
          {!hasFrame ? (
            <div className="mirror-empty">
              Iniciando espejo…
              <br />
              <span style={{ fontSize: 12 }}>
                El contenido protegido con DRM se vera en negro: se reproduce en la TV.
              </span>
            </div>
          ) : null}
        </div>

        <div className="searchbar" style={{ marginTop: 10 }}>
          <input
            placeholder="Escribir en la pagina…"
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                const value = (event.target as HTMLInputElement).value;
                if (value) send({ type: "input:text", text: value });
                (event.target as HTMLInputElement).value = "";
              }
            }}
          />
          <button
            onClick={() => send({ type: "input:key", key: "Enter" })}
            title="Enter"
          >
            ⏎
          </button>
          <button onClick={() => send({ type: "input:key", key: "Escape" })}>Esc</button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* remote app                                                          */
/* ------------------------------------------------------------------ */

function RemoteApp() {
  const [state, setState] = useState<StateSnapshot | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const [notice, setNotice] = useState<{ level: "info" | "error"; message: string } | null>(null);
  const [tab, setTab] = useState<"queue" | "mirror">("queue");
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const snapshot = await api<StateSnapshot>("/api/state");
      setState(snapshot);
      setUnauthorized(false);
    } catch (problem) {
      if (problem instanceof Error && problem.message === "unauthorized") setUnauthorized(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useSocket(!unauthorized, setState, (level, message) => {
    setNotice({ level, message });
    setTimeout(() => setNotice(null), 4500);
  });

  if (unauthorized) {
    return (
      <PinGate
        onOk={() => {
          setUnauthorized(false);
          void refresh();
        }}
      />
    );
  }

  if (loading || !state) {
    return <div className="center muted">Conectando…</div>;
  }

  const current = state.current;
  const queue = state.queue.filter((item) => item.id !== current?.id);

  return (
    <div className="app">
      <div className="header">
        <div className="brand">
          <span className={`dot ${state.browser.connected ? "on" : ""}`} />
          Manipulator
        </div>
        <div className="addr">
          {state.server.ip}:{state.server.port}
          {state.browser.name ? ` · ${state.browser.name}` : ""}
        </div>
      </div>

      {state.browser.error ? (
        <div className="card" style={{ borderColor: "rgba(248,113,113,0.4)", fontSize: 13 }}>
          <strong>Navegador:</strong> {state.browser.error}
          <div style={{ marginTop: 8 }}>
            <button
              onClick={() =>
                void api("/api/browser/restart", { method: "POST" }).catch((error) =>
                  setNotice({ level: "error", message: error.message }),
                )
              }
            >
              Reintentar
            </button>
          </div>
        </div>
      ) : null}

      {tab === "queue" ? (
        <>
          <NowPlaying current={current} playback={state.playback} volume={state.volume} />
          <SearchPanel onAdded={() => void refresh()} />
          <QueueList queue={queue} currentId={null} />
        </>
      ) : (
        <MirrorPanel />
      )}

      <div className="tabbar">
        <button className={tab === "queue" ? "active" : ""} onClick={() => setTab("queue")}>
          Cola
        </button>
        <button className={tab === "mirror" ? "active" : ""} onClick={() => setTab("mirror")}>
          Remoto
        </button>
      </div>

      {notice ? <Notice level={notice.level} message={notice.message} /> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* host page (TV)                                                      */
/* ------------------------------------------------------------------ */

interface HostState {
  server: { ip: string; port: number; url: string };
  browser: { connected: boolean; error: string | null };
  current: { title: string; provider: string } | null;
  playback: PlaybackSnapshot | null;
  next: QueueItem | null;
  queueSize: number;
}

function HostPage() {
  const [host, setHost] = useState<HostState | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const data = await api<HostState>("/api/host");
        if (alive) setHost(data);
      } catch {}
    };
    void load();
    const timer = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const hostLabel = host ? `${host.server.ip}:${host.server.port}` : "…";

  return (
    <div className="host">
      <div className="host-grid">
        <div>
          <div className="muted" style={{ letterSpacing: "0.18em", textTransform: "uppercase", fontSize: 13 }}>
            Manipulator
          </div>
          <h1>Serving in</h1>
          <div className="url">{hostLabel}</div>
          <div className="muted" style={{ fontSize: 16 }}>
            Abre esa direccion en el movil o escanea el codigo.
          </div>

          <div className="nowplaying">
            {host?.current ? (
              <>
                <span className="badge">{host.current.provider}</span>
                <strong>{host.current.title}</strong>
                {host.playback?.ad ? <span className="badge warn">anuncio</span> : null}
              </>
            ) : host?.next ? (
              <>
                Siguiente: <strong>{host.next.title}</strong>
              </>
            ) : (
              <span className="muted">Cola vacia · esperando contenido</span>
            )}
          </div>
          <div className="muted" style={{ fontSize: 13, marginTop: 10 }}>
            {host?.browser.connected ? "Navegador conectado" : host?.browser.error ?? "Conectando navegador…"}
            {host ? ` · ${host.queueSize} en cola` : ""}
          </div>
        </div>
        <div>
          <img className="qr" src="/api/qr" alt="QR" />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

function setupHead(): void {
  const links: Array<[string, string]> = [
    ["manifest", "/manifest.webmanifest"],
    ["icon", "/icon.svg"],
    ["apple-touch-icon", "/icon.svg"],
  ];
  for (const [rel, href] of links) {
    if (document.head.querySelector(`link[rel="${rel}"]`)) continue;
    const link = document.createElement("link");
    link.rel = rel;
    link.href = href;
    document.head.appendChild(link);
  }
}

setupHead();

function App() {
  const isHost = useMemo(() => new URLSearchParams(location.search).has("host"), []);
  return isHost ? <HostPage /> : <RemoteApp />;
}

const container = document.getElementById("root");
if (container) createRoot(container).render(<App />);
