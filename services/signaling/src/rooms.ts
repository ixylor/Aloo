// Room rules for the pairing server, as plain functions so they can be tested without a network.
// The server only introduces two devices: it passes small connection messages between them and
// never sees file data.

/** A room is closed after this long without any message. */
export const idleLimitMs = 10 * 60 * 1000;
/** Largest connection message passed on, in bytes. */
export const maxMessageBytes = 16 * 1024;
/** A sender and a receiver. */
export const maxPeers = 2;
/** Message types passed from one device to the other. Anything else is refused. */
export const relayedTypes = ["offer", "answer", "ice", "bye"] as const;
export type RelayedType = (typeof relayedTypes)[number];

export type Role = "send" | "receive";

type RandomFill = (bytes: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>;
const fill: RandomFill = (bytes) => crypto.getRandomValues(bytes);

/** A six-digit code, evenly spread over 000000–999999 (rejection sampling, no modulo bias). */
export function makeCode(random: RandomFill = fill): string {
  const limit = Math.floor(2 ** 32 / 1_000_000) * 1_000_000;
  const word = new Uint32Array(1);
  for (;;) {
    random(new Uint8Array(word.buffer));
    if (word[0] < limit) return String(word[0] % 1_000_000).padStart(6, "0");
  }
}

/** A random 128-bit room id as 32 lowercase hex characters, for links and QR codes. */
export function makeRoomId(random: RandomFill = fill): string {
  return Array.from(random(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const isCode = (value: string) => /^\d{6}$/.test(value);
export const isRoomId = (value: string) => /^[0-9a-f]{32}$/.test(value);

/** Splits the ALLOWED_ORIGINS setting ("https://a.example, https://b.example") into origins. */
export function parseOrigins(setting: string | undefined): string[] {
  return (setting ?? "").split(/[\s,]+/).map((origin) => origin.replace(/\/+$/, "")).filter(Boolean);
}

/** Pages on this computer (any port) and the configured site addresses may use the server. */
export function originAllowed(origin: string | null, allowed: readonly string[]): boolean {
  if (!origin) return false;
  if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/.test(origin)) return true;
  return allowed.includes(origin);
}

/** Whether another device may join a room that has these roles connected. */
export function admit(connected: readonly Role[], role: Role): { ok: true } | { ok: false; status: number; reason: string } {
  if (connected.length >= maxPeers) return { ok: false, status: 409, reason: "full" };
  if (connected.includes(role)) return { ok: false, status: 409, reason: "taken" };
  if (role === "receive" && !connected.includes("send")) return { ok: false, status: 404, reason: "not-found" };
  return { ok: true };
}

/** Checks one message from a device before it is passed on. Returns the reason when refused. */
export function checkMessage(message: string | ArrayBuffer): { ok: true; type: RelayedType } | { ok: false; reason: string } {
  if (typeof message !== "string") return { ok: false, reason: "binary" };
  // Each UTF-16 unit is at most 3 bytes in UTF-8, so short strings skip the exact count.
  if (message.length * 3 > maxMessageBytes && new TextEncoder().encode(message).length > maxMessageBytes) {
    return { ok: false, reason: "too-big" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(message);
  } catch {
    return { ok: false, reason: "not-json" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, reason: "not-object" };
  const type = (parsed as { type?: unknown }).type;
  if (!relayedTypes.includes(type as RelayedType)) return { ok: false, reason: "unknown-type" };
  return { ok: true, type: type as RelayedType };
}

/** A token bucket: a burst of `capacity` actions, then `perSecond` more each second. */
export interface Bucket { tokens: number; at: number }
export interface Rate { capacity: number; perSecond: number }
/** Messages from one connection: enough for an offer, an answer and a burst of ICE candidates. */
export const messageRate: Rate = { capacity: 60, perSecond: 5 };
/** New rooms and code look-ups from one address: a few tries, then one every five seconds. */
export const lookupRate: Rate = { capacity: 10, perSecond: 0.2 };

export const fullBucket = (rate: Rate, now: number): Bucket => ({ tokens: rate.capacity, at: now });

export function takeToken(bucket: Bucket, now: number, rate: Rate = messageRate): { allowed: boolean; bucket: Bucket } {
  const refilled = Math.min(rate.capacity, bucket.tokens + Math.max(0, now - bucket.at) / 1000 * rate.perSecond);
  if (refilled < 1) return { allowed: false, bucket: { tokens: refilled, at: now } };
  return { allowed: true, bucket: { tokens: refilled - 1, at: now } };
}

/** When an idle room should close, given the last activity of each connection. */
export function closesAt(lastActivity: readonly number[], created: number): number {
  return Math.max(created, ...lastActivity) + idleLimitMs;
}

/** A code stays claimed until it expires; a new room may take it after that. */
export interface CodeClaim { room: string; expires: number }
export function claimable(existing: CodeClaim | undefined, now: number) {
  return !existing || existing.expires <= now;
}
