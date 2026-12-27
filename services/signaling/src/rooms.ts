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

/** The configured site addresses may use the server; pages on this computer only when the
 * server runs for local development (ALLOW_LOCAL=1, never set in production). */
export function originAllowed(origin: string | null, allowed: readonly string[], allowLocal = false): boolean {
  if (!origin) return false;
  if (allowLocal && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/.test(origin)) return true;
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
export interface CodeClaim { room: string; expires: number; used?: boolean }
export function claimable(existing: CodeClaim | undefined, now: number) {
  return !existing || existing.expires <= now;
}

// ---- Stricter rules: registered single-use rooms, rebuilt messages, guessing limits. ----

/** A room is closed this long after it was made, however busy it is. */
export const maxRoomMs = 30 * 60 * 1000;
/** After this many refused joins a room is locked for good. */
export const maxRefusedJoins = 20;
/** Bad messages from one connection before it is closed. */
export const strikeLimit = 5;
/** Wrong codes one address may try per minute. */
export const wrongCodeRate = { tries: 5, windowMs: 60_000 };

/** What the server remembers about a room it made. A room it did not make has no state. */
export interface RoomState {
  code: string;
  created: number;
  /** A sender has joined (a room never takes a second one). */
  sender: boolean;
  /** A receiver has joined (a room never takes a second one). */
  paired: boolean;
  refused: number;
  locked: boolean;
}

export type Verdict = { ok: true } | { ok: false; status: number; reason: string };

/** Whether a device may join, and the room's state afterwards. Rooms are single-use: once a
 * sender and a receiver have joined, nobody else ever does, even after they leave. */
export function joinRoom(state: RoomState, connected: readonly Role[], role: Role): { verdict: Verdict; state: RoomState };
export function joinRoom(state: RoomState | undefined, connected: readonly Role[], role: Role): { verdict: Verdict; state: RoomState | undefined };
export function joinRoom(state: RoomState | undefined, connected: readonly Role[], role: Role): { verdict: Verdict; state: RoomState | undefined } {
  if (!state) return { verdict: { ok: false, status: 404, reason: "not-found" }, state };
  let verdict: Verdict;
  if (state.locked) verdict = { ok: false, status: 423, reason: "locked" };
  else if (role === "send" && state.sender) verdict = { ok: false, status: 409, reason: connected.includes("send") ? "taken" : "used" };
  else if (role === "receive" && state.paired) verdict = { ok: false, status: 409, reason: "used" };
  else verdict = admit(connected, role);
  if (!verdict.ok) {
    const refused = state.refused + 1;
    return { verdict, state: { ...state, refused, locked: state.locked || refused >= maxRefusedJoins } };
  }
  return { verdict, state: role === "send" ? { ...state, sender: true } : { ...state, paired: true } };
}

/** When a room closes: ten minutes after the last message, and never later than 30 minutes. */
export function roomEndsAt(lastActivity: readonly number[], created: number) {
  return Math.min(closesAt(lastActivity, created), created + maxRoomMs);
}

/** A code leads to its room until it expires or its room has been paired. */
export function codeResolvable(claim: CodeClaim | undefined, now: number) {
  return !!claim && claim.expires > now && !claim.used;
}

/** Whether an address that tried these wrong codes (times in ms) may try another now. */
export function wrongCodeAllowed(tries: readonly number[], now: number) {
  return tries.filter((at) => now - at < wrongCodeRate.windowMs).length < wrongCodeRate.tries;
}

/** The key limits are counted under: an IPv4 address, or the /64 network of an IPv6 address
 * (one home or phone usually has a whole /64, so the last part is free to change). */
export function addressKey(address: string | null): string {
  if (!address) return "local";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) return address;
  if (!/^[0-9a-f:]+$/i.test(address) || !address.includes(":")) return "other";
  const [head, tail = ""] = address.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = address.includes("::") && tail ? tail.split(":") : [];
  const groups = address.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  if (groups.length !== 8 || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return "other";
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

const maxSdp = 12 * 1024;
const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const noControls = (value: string) => !/[\u0000-\u001f\u007f]/.test(value);

function cleanIce(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const { candidate, sdpMid, sdpMLineIndex, usernameFragment } = value as Record<string, unknown>;
  if (!isText(candidate, 1024) || !noControls(candidate) || (candidate !== "" && !candidate.startsWith("candidate:"))) return null;
  if (sdpMid !== null && sdpMid !== undefined && !(isText(sdpMid, 32) && noControls(sdpMid))) return null;
  if (sdpMLineIndex !== null && sdpMLineIndex !== undefined && !(Number.isInteger(sdpMLineIndex) && (sdpMLineIndex as number) >= 0 && (sdpMLineIndex as number) < 64)) return null;
  if (usernameFragment !== null && usernameFragment !== undefined && !(isText(usernameFragment, 256) && noControls(usernameFragment))) return null;
  return {
    candidate, sdpMid: sdpMid ?? null, sdpMLineIndex: sdpMLineIndex ?? null,
    ...(usernameFragment !== undefined && usernameFragment !== null ? { usernameFragment } : {}),
  };
}

/** Checks a message from one device strictly and rebuilds it from the known fields only, so
 * nothing else is passed on. Only the sending side may offer, only the receiving side answer. */
export function cleanMessage(message: string | ArrayBuffer, from: Role): { ok: true; text: string } | { ok: false; reason: string } {
  const checked = checkMessage(message);
  if (!checked.ok) return checked;
  const value = JSON.parse(message as string) as Record<string, unknown>;
  switch (checked.type) {
    case "offer":
    case "answer": {
      if ((checked.type === "offer") !== (from === "send")) return { ok: false, reason: "wrong-side" };
      const description = value.description as Record<string, unknown> | undefined;
      if (!description || typeof description !== "object" || description.type !== checked.type) return { ok: false, reason: "bad-message" };
      if (!isText(description.sdp, maxSdp) || !description.sdp.startsWith("v=0\r\n")) return { ok: false, reason: "bad-message" };
      return { ok: true, text: JSON.stringify({ type: checked.type, description: { type: checked.type, sdp: description.sdp } }) };
    }
    case "ice": {
      const candidate = cleanIce(value.candidate);
      return candidate ? { ok: true, text: JSON.stringify({ type: "ice", candidate }) } : { ok: false, reason: "bad-message" };
    }
    case "bye":
      return { ok: true, text: JSON.stringify({ type: "bye" }) };
  }
}

/** Requests from this computer: no address at all, or a loopback one. Cloudflare never reports
 * these for a visitor, so only the local development server sees them. */
export function isLocalAddress(address: string | null) {
  return !address || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(address) || address === "::1";
}
