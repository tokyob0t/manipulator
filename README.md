# manipulator

Mando remoto para un navegador real que se ve en la TV. El móvil entra a una PWA en la red local, encola contenido y controla la reproducción; el audio y el video salen por el navegador del host, no por el teléfono.

```
móvil (PWA)  ── WS/REST ──►  manipulator (Bun + Hono)  ── CDP ──►  Chrome del host
                                                                       │
                                                                     TV / HDMI
```

## Por qué Chrome y no un reproductor propio

Spotify, Netflix y parte de YouTube usan Widevine. El CDM de producción solo funciona en navegadores branded (Chrome, Edge, Brave, Vivaldi) y exige firma VMP en Windows y macOS. Electron, Tauri, Chromium de test y Playwright Chromium no lo llevan. Por eso manipulator no reproduce: **orquesta** un Chrome real con perfil persistente.

Consecuencia conocida: el contenido DRM aparece **negro** en el espejo remoto. Es protección de salida, no un bug. El video se ve en la TV.

## Requisitos

- Bun 1.4+
- Google Chrome (o Edge / Brave / Vivaldi) instalado
- Un display activo (no sirve una sesión de servicio en Windows ni headless)

## Empezar

```bash
bun install
bun run spike      # fase 0: comprueba Widevine, screencast y clicks
bun run dev        # arranca servidor + navegador
```

`dev` imprime la URL remota (por ejemplo `http://192.168.1.12:8787`). Ábrela en el móvil o escanea el QR que aparece en el navegador del host.

En el primer arranque:

1. Chrome abre el perfil dedicado `.manipulator/profile` en la home (`Serving in …`).
2. Inicia sesión en YouTube / Spotify **una vez** en esa ventana. El perfil persiste.
3. Para bloquear anuncios, instala **uBlock Origin Lite** una sola vez desde `chrome://extensions`. Al vivir en el perfil persistente sobrevive a todos los arranques (el flag `--load-extension` está bloqueado en Chrome branded desde la v137).

## Uso

- **Cola**: buscar en YouTube o pegar una URL, añadir, reproducir ahora, borrar. El motor avanza solo al terminar.
- **Remoto**: espejo del navegador del host. Arrastra para hacer scroll, toca para clicar, usa la barra de URL para navegar a cualquier sitio, y "Cerrar popups" para limpiar ventanas emergentes.
- **Home (⌂)**: devuelve el navegador del host a la pantalla `Serving in…` con el QR.

## Configuración

Copia `.env.example` a `.env` (Bun lo lee solo) o exporta variables.

| Variable | Default | Para qué |
|---|---|---|
| `MANIPULATOR_PORT` | `8787` | Puerto de la PWA |
| `MANIPULATOR_PIN` | vacío | PIN de emparejamiento (recomendado) |
| `MANIPULATOR_BROWSER` | `auto` | `chrome`, `edge`, `brave`, `vivaldi`, `chromium` |
| `MANIPULATOR_CHROME_BIN` | — | Ruta explícita al binario |
| `MANIPULATOR_KIOSK` | `1` | Ventana `--app` a pantalla completa |
| `MANIPULATOR_MIRROR_FPS` | `10` | Frames por segundo del espejo |
| `MANIPULATOR_POPUPS` | `1` | Cerrar ventanas emergentes desconocidas |

## Cómo funciona

- **Motor de cola** (`src/engine.ts`): máquina de estados `queued → playing → done/error`, poll de 1 s sobre los elementos `<video>/<audio>` de todos los frames, incluidos iframes cross-origin vía CDP.
- **Proveedores** (`src/providers/`): YouTube conduce la página real (Premium = sin anuncios) y Spotify usa los `data-testid` del reproductor web (funciona en cuentas Free; si algún día hay Premium se puede conmutar a Web API + SDK).
- **Sitios genéricos**: evaluación de media en todos los frames + bloqueo de red + cierre de popups + clicks por coordenadas desde el espejo. El bloqueo de anuncios **no se aplica** en YouTube/Spotify a propósito: allí dispararía el muro anti-adblock.
- **Espejo** (`src/browser/chromium.ts`): `Page.startScreencast` (JPEG, 10 fps, 1024 px) por WebSocket. Se detiene cuando no hay clientes.
- **Navegador desacoplado**: Chrome arranca en segundo plano con `--remote-debugging-port` y su propio `--user-data-dir`. Reiniciar `manipulator` **no** corta la reproducción; el servidor se reconecta.

## Límites conocidos

- DRM negro en el espejo (por diseño).
- Spotify Free tiene anuncios y no permite seek desde la API; el adaptador usa la UI.
- Los sitios tipo pelis182 cambian a menudo; el espejo es la vía genérica, no hay adaptadores frágiles por sitio.
- Firefox no es compatible con el modo espejo: WebDriver BiDi graba a fichero y no emite frames. Queda como driver futuro degradado (polling).
- El volumen se controla en el elemento `<video>`; el mezclador del sistema es un fallback por plataforma.
- macOS: `caffeinate` evita la suspensión. Linux: `systemd-inhibit`. Windows: pendiente de un helper.

## Estado

- [x] Fase 0 — spike (Widevine, screencast, click)
- [x] Fase 1 — servidor, home con QR, cola SQLite, YouTube, transporte, PWA
- [x] Fase 2 — espejo, input, bloqueo de red, popups
- [ ] Fase 3 — validación en Windows/Linux
- [~] Fase 4 — Spotify (adaptador UI escrito; falta validarlo con una cuenta real)
- [ ] Fase 5 — driver Firefox BiDi (opcional)
