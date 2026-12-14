import { createHash, timingSafeEqual } from "node:crypto";
import type { Context, Next } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { config } from "./config";

const COOKIE = "manipulator_session";

function token(): string {
  return createHash("sha256").update(`manipulator:v1:${config.pin}`).digest("hex");
}

export function pinRequired(): boolean {
  return config.pin !== null;
}

export function verifyPin(candidate: string): boolean {
  if (!config.pin) return true;
  const a = Buffer.from(createHash("sha256").update(candidate).digest("hex"));
  const b = Buffer.from(createHash("sha256").update(config.pin).digest("hex"));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function grant(c: Context): void {
  setCookie(c, COOKIE, token(), {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
}

export function revoke(c: Context): void {
  deleteCookie(c, COOKIE, { path: "/" });
}

export function isAuthorized(c: Context): boolean {
  if (!config.pin) return true;
  const value = getCookie(c, COOKIE);
  if (!value) return false;
  const expected = Buffer.from(token());
  const actual = Buffer.from(value);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function isAuthorizedHeaders(headers: Headers): boolean {
  if (!config.pin) return true;
  const cookie = headers.get("cookie") ?? "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!match) return false;
  const expected = Buffer.from(token());
  const actual = Buffer.from(match[1]);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function requireAuth(c: Context, next: Next): Promise<Response | void> {
  if (isAuthorized(c)) return next();
  return c.json({ error: "unauthorized" }, 401);
}
