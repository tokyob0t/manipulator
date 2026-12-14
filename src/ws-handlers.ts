import type { BrowserDriver } from "./browser/driver";
import type { Engine } from "./engine";
import type { ClientMessage } from "./shared/types";
import { normalizeUrl } from "./util";

interface Deps {
  engine: Engine;
  driver: BrowserDriver;
}

async function point(driver: BrowserDriver, x: number, y: number) {
  const size = await driver.viewport();
  return {
    x: Math.round(Math.min(1, Math.max(0, x)) * size.width),
    y: Math.round(Math.min(1, Math.max(0, y)) * size.height),
  };
}

export async function handleClientMessage(raw: string, deps: Deps): Promise<void> {
  let message: ClientMessage;
  try {
    message = JSON.parse(raw) as ClientMessage;
  } catch {
    return;
  }

  const { engine, driver } = deps;

  switch (message.type) {
    case "mirror:start":
      await engine.startMirror();
      break;
    case "mirror:stop":
      await engine.stopMirror();
      break;

    case "input:click": {
      const { x, y } = await point(driver, message.x, message.y);
      await driver.click(x, y, message.button ?? "left");
      break;
    }
    case "input:wheel": {
      const { x, y } = await point(driver, message.x ?? 0.5, message.y ?? 0.5);
      await driver.wheel(x, y, message.dy);
      break;
    }
    case "input:text":
      await driver.type(message.text);
      break;
    case "input:key":
      await driver.press(message.key);
      break;

    case "nav":
      if (message.action === "back") await driver.goBack();
      else if (message.action === "forward") await driver.goForward();
      else if (message.action === "reload") await driver.reload();
      else await engine.goHome();
      engine.broadcast();
      break;

    case "open": {
      const url = normalizeUrl(message.url);
      if (url) await engine.openUrl(url);
      break;
    }
  }
}
