import { spawn, spawnSync, type ChildProcess } from "node:child_process";

export interface Platform {
  name: "macos" | "linux" | "windows";
  setSystemVolume(fraction: number): Promise<void>;
  inhibitSleep(enable: boolean): Promise<void>;
  dispose(): void;
}

class MacosPlatform implements Platform {
  name = "macos" as const;
  private sleeper: ChildProcess | null = null;

  async setSystemVolume(fraction: number): Promise<void> {
    const percent = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
    spawnSync("osascript", ["-e", `set volume output volume ${percent}`], { stdio: "ignore" });
  }

  async inhibitSleep(enable: boolean): Promise<void> {
    if (enable && !this.sleeper) {
      const child = spawn("caffeinate", ["-dimsu"], { stdio: "ignore" });
      child.on("error", () => {
        if (this.sleeper === child) this.sleeper = null;
      });
      child.unref();
      this.sleeper = child;
    } else if (!enable && this.sleeper) {
      this.sleeper.kill();
      this.sleeper = null;
    }
  }

  dispose(): void {
    this.sleeper?.kill();
  }
}

class LinuxPlatform implements Platform {
  name = "linux" as const;
  private sleeper: ChildProcess | null = null;

  async setSystemVolume(fraction: number): Promise<void> {
    const percent = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
    const pipewire = spawnSync("wpctl", ["set-volume", "@DEFAULT_AUDIO_SINK@", `${percent}%`], {
      stdio: "ignore",
    });
    if (pipewire.status === 0) return;
    spawnSync("pactl", ["set-sink-volume", "@DEFAULT_SINK@", `${percent}%`], { stdio: "ignore" });
  }

  async inhibitSleep(enable: boolean): Promise<void> {
    if (enable && !this.sleeper) {
      const child = spawn(
        "systemd-inhibit",
        ["--what=idle:sleep", "--why=manipulator is playing media", "sleep", "infinity"],
        { stdio: "ignore" },
      );
      // En sistemas sin systemd el binario no existe: que no tumbe el proceso.
      child.on("error", () => {
        if (this.sleeper === child) this.sleeper = null;
      });
      child.unref();
      this.sleeper = child;
    } else if (!enable && this.sleeper) {
      this.sleeper.kill();
      this.sleeper = null;
    }
  }

  dispose(): void {
    this.sleeper?.kill();
  }
}

class WindowsPlatform implements Platform {
  name = "windows" as const;

  async setSystemVolume(): Promise<void> {
    // Sin dependencias nativas el volumen se controla en el elemento <video>.
  }

  async inhibitSleep(enable: boolean): Promise<void> {
    if (!enable) return;
    spawnSync(
      "powershell",
      ["-NoProfile", "-Command", "presentationsettings /start 2>$null; exit 0"],
      { stdio: "ignore", windowsHide: true },
    );
  }

  dispose(): void {}
}

export function createPlatform(): Platform {
  switch (process.platform) {
    case "darwin":
      return new MacosPlatform();
    case "linux":
      return new LinuxPlatform();
    default:
      return new WindowsPlatform();
  }
}
