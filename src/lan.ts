import { networkInterfaces } from "node:os";

const PREFERRED = ["en0", "en1", "eth0", "wlan0", "wlp", "Wi-Fi", "Ethernet"];

export interface LanAddress {
  ip: string;
  iface: string;
}

export function lanAddress(): LanAddress {
  const interfaces = networkInterfaces();
  const candidates: LanAddress[] = [];

  for (const [name, addresses] of Object.entries(interfaces)) {
    for (const address of addresses ?? []) {
      if (address.family !== "IPv4" || address.internal) continue;
      candidates.push({ ip: address.address, iface: name });
    }
  }

  if (candidates.length === 0) return { ip: "127.0.0.1", iface: "loopback" };

  for (const preferred of PREFERRED) {
    const match = candidates.find((c) => c.iface === preferred);
    if (match) return match;
  }

  const private24 = candidates.find((c) => /^192\.168\./.test(c.ip));
  if (private24) return private24;

  const private10 = candidates.find((c) => /^10\./.test(c.ip));
  if (private10) return private10;

  return candidates[0];
}

export function publicUrl(port: number): string {
  return `http://${lanAddress().ip}:${port}`;
}
