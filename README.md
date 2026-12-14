# manipulator

**English** · [Español](README.es.md)

Remote control for a real browser on your TV. Your phone opens a PWA on the local network, queues content and controls playback; audio and video come out of the host browser, not the phone.

```
phone (PWA)  ── WS/REST ──►  manipulator (Bun + Hono)  ── CDP ──►  host Chrome
                                                                       │
                                                                    TV / HDMI
```

## Why Chrome and not a custom player

Spotify, Netflix and part of YouTube use Widevine. The production CDM only works in branded browsers (Chrome, Edge, Brave, Vivaldi) and requires VMP signing on Windows and macOS. Electron, Tauri, test Chromium and Playwright Chromium don't ship it. That's why manipulator doesn't play media: it **orchestrates** a real Chrome with a persistent profile.

Known consequence: DRM content shows **black** in the remote mirror. That's output protection, not a bug. The video is on the TV.

## Requirements

- Bun 1.4+
- Google Chrome (or Edge / Brave / Vivaldi) installed
- An active display (a Windows service session or headless won't work)

## Download

Prebuilt binaries are published on the [releases page](https://github.com/tokyob0t/manipulator/releases):

- **Windows x64**: `manipulator-0.1.0-windows-x64.exe`
- **Linux x64**: `manipulator-0.1.0-linux-x64.tar.gz` (`tar xzf`, then `./manipulator`)

They still need Google Chrome installed and a graphical session; the browser is not bundled. The binaries are unsigned (Windows SmartScreen may warn) and are experimental on these platforms. macOS is currently source-only. `manipulator --version` prints the build version.

## Getting started

```bash
bun install
bun run spike      # phase 0: checks Widevine, screencast and clicks
bun run dev        # starts server + browser
```

`dev` prints the remote URL (for example `http://192.168.1.12:8787`). Open it on your phone or scan the QR code shown in the host browser.

On first launch:

1. Chrome opens the dedicated profile `.manipulator/profile` on the home screen (`Serving in …`).
2. Sign in to YouTube / Spotify **once** in that window. The profile persists.

No extension is needed: ad blocking is built into the app (see below).

## Usage

- **Queue**: search YouTube or paste a URL, add, play now, delete. The engine advances automatically when an item ends.
- **Remote**: mirror of the host browser. Drag to scroll, tap to click, use the URL bar to navigate anywhere, and "Close popups" to clean up pop-up windows.
- **Home (⌂)**: returns the host browser to the `Serving in…` screen with the QR code.

## Configuration

Copy `.env.example` to `.env` (Bun reads it automatically) or export the variables.

| Variable | Default | Purpose |
|---|---|---|
| `MANIPULATOR_PORT` | `8787` | PWA port |
| `MANIPULATOR_PIN` | empty | Pairing PIN (recommended) |
| `MANIPULATOR_BROWSER` | `auto` | `chrome`, `edge`, `brave`, `vivaldi`, `chromium` |
| `MANIPULATOR_CHROME_BIN` | — | Explicit path to the browser binary |
| `MANIPULATOR_KIOSK` | `1` | Fullscreen `--app` window |
| `MANIPULATOR_MIRROR_FPS` | `10` | Mirror frames per second |
| `MANIPULATOR_POPUPS` | `1` | Close unknown pop-up windows |
| `MANIPULATOR_ADBLOCK` | `1` | Ad blocking on generic sites |

The queue, Chrome profile and adblock cache live in a per-user data directory:

- macOS: `~/Library/Application Support/Manipulator`
- Linux: `~/.local/share/manipulator` (or `$XDG_DATA_HOME/manipulator`)
- Windows: `%LOCALAPPDATA%\Manipulator`
- Source checkout: `.manipulator/` next to the repo

Override it with `MANIPULATOR_DATA_DIR`.

## Database

The queue lives in SQLite through **Drizzle ORM** (`src/schema.ts`), with no hand-written SQL.

```bash
bun run db:generate   # after changing the schema: creates a migration in drizzle/
bun run db:studio     # visual database browser
```

Migrations run automatically on startup, so updating the app never loses the queue or the saved volume.

## Ad blocking

It uses the **Ghostery** engine (`@ghostery/adblocker`), the same one behind its extension and compatible with uBlock Origin / EasyList filter lists. No uBO or any other extension is needed: the app intercepts requests over CDP, aborts those matched by the lists, and injects the CSS that hides ad slots plus the anti-adblock scriptlets.

- Lists are downloaded once and cached for 7 days in `.manipulator/adblocker.bin`.
- Only enabled for the **generic** provider; YouTube and Spotify are exempt on purpose (there, blocking triggers anti-adblock walls and breaks the player).
- Popup closing and `window.open`/`alert`/`confirm` neutralization stay active at all times.
- If you prefer uBlock Origin Lite for its full panel, you can install it manually in the persistent profile from `chrome://extensions`; they coexist fine.

## How it works

- **Queue engine** (`src/engine.ts`): `queued → playing → done/error` state machine, 1 s poll over the `<video>/<audio>` elements of every frame, including cross-origin iframes via CDP.
- **Providers** (`src/providers/`): YouTube drives the real page (Premium = no ads) and Spotify uses the web player's `data-testid` hooks (works on Free accounts; if Premium ever appears, it can switch to Web API + SDK).
- **Generic sites**: media evaluation across all frames + blocklists + popup closing + coordinate clicks from the mirror. Ad blocking is **not** applied to YouTube/Spotify on purpose.
- **Mirror** (`src/browser/chromium.ts`): `Page.startScreencast` (JPEG, 10 fps, 1024 px) over WebSocket. It stops when there are no clients.
- **Decoupled browser**: Chrome starts in the background with `--remote-debugging-port` and its own `--user-data-dir`. Restarting `manipulator` does **not** interrupt playback; the server reconnects.
- **UI**: `web/index.html` with Bun imports (React without a separate bundler). Static assets (manifest, icon, service worker) live in `web/public/`.

## Known limitations

- Black DRM in the mirror (by design).
- Spotify Free has ads and doesn't allow seeking from the API; the adapter drives the UI.
- Sites like pelis182 change often; the mirror is the generic path, with no fragile per-site adapters.
- Ad blocking intercepts requests, so it disables the HTTP cache on those pages: slightly slower in exchange for zero banners.
- Firefox doesn't support mirror mode: WebDriver BiDi records to a file and doesn't emit frames. It remains a future degraded driver (polling).
- Volume is controlled on the `<video>` element; the system mixer is a per-platform fallback.
- macOS: `caffeinate` prevents sleep. Linux: `systemd-inhibit`. Windows: helper pending.

## Status

- [x] Phase 0 — spike (Widevine, screencast, click)
- [x] Phase 1 — server, home with QR, SQLite queue, YouTube, transport, PWA
- [x] Phase 2 — mirror, input, built-in ad blocking, popups
- [ ] Phase 3 — validation on Windows/Linux
- [~] Phase 4 — Spotify (UI adapter written; pending validation with a real account)
- [ ] Phase 5 — Firefox BiDi driver (optional)

## License

MIT © 2026 tokyob0t
