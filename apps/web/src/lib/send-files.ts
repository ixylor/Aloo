// Send files: the rules for pairing two devices and moving files between them, as pure helpers.
import { safeFileName } from "./crypto-stream";

/** Where the pairing server is. Set PUBLIC_SIGNAL_URL when building to use another address.
 * Pages opened from this computer use the local development server (`pnpm signal:dev`). */
export const productionSignalUrl = "https://signal.alloo.app";
export const devSignalUrl = "http://127.0.0.1:8789";

export function signalUrl(configured: string | undefined, hostname: string) {
  if (configured) return configured.replace(/\/+$/, "");
  return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname) ? devSignalUrl : productionSignalUrl;
}

/** Public address-finding servers only. There is no relay: files never pass through a server. */
export const iceServers = [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun.cloudflare.com:3478" }];

/** Each piece of file data sent over the connection. */
export const chunkSize = 64 * 1024;
/** File data read (and checked) at a time. */
export const readSize = 1024 * 1024;
/** Sending pauses while more than this is waiting in the connection, and resumes at the low mark. */
export const highWater = 4 * 1024 * 1024;
export const lowWater = 1024 * 1024;
/** Longest name accepted from the other device. */
export const maxNameLength = 255;
/** Most files in one go. */
export const maxFiles = 10_000;

/** "123 456", "123-456" → "123456"; anything else that is not six digits → "". */
export function cleanCode(input: string) {
  const digits = input.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(digits) ? digits : "";
}

/** The room id in a link's "#room=…" part, if it is a valid one. */
export function roomFromHash(hash: string) {
  const room = new URLSearchParams(hash.replace(/^#/, "")).get("room") ?? "";
  return /^[0-9a-f]{32}$/.test(room) ? room : "";
}

export interface FileInfo { name: string; size: number }

/** Messages between the two devices over the data channel. File data travels as binary
 * messages between a "file" and its "end"; everything else is one of these, as JSON. */
export type Control =
  | { t: "list"; files: FileInfo[] }
  | { t: "file"; i: number; name: string; size: number }
  | { t: "end"; i: number; sha256: string }
  | { t: "checked"; i: number; ok: boolean }
  | { t: "done" }
  | { t: "cancel" };

export const encodeControl = (message: Control) => JSON.stringify(message);

const isIndex = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) < maxFiles;
const isSize = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isName = (value: unknown): value is string => typeof value === "string" && value.length <= maxNameLength * 4;
const isInfo = (value: unknown): value is FileInfo =>
  !!value && typeof value === "object" && isName((value as FileInfo).name) && isSize((value as FileInfo).size);

/** Reads a message from the other device; anything unexpected is refused (null). */
export function parseControl(text: string): Control | null {
  if (text.length > 4 * 1024 * 1024) return null;
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  switch (value.t) {
    case "list":
      return Array.isArray(value.files) && value.files.length <= maxFiles && value.files.every(isInfo)
        ? { t: "list", files: value.files.map(({ name, size }) => ({ name, size })) } : null;
    case "file":
      return isIndex(value.i) && isName(value.name) && isSize(value.size)
        ? { t: "file", i: value.i, name: value.name, size: value.size } : null;
    case "end":
      return isIndex(value.i) && typeof value.sha256 === "string" && /^[0-9a-f]{64}$/.test(value.sha256)
        ? { t: "end", i: value.i, sha256: value.sha256 } : null;
    case "checked":
      return isIndex(value.i) && typeof value.ok === "boolean" ? { t: "checked", i: value.i, ok: value.ok } : null;
    case "done":
    case "cancel":
      return { t: value.t };
    default:
      return null;
  }
}

/** A name that is safe to save a received file under: no folders, control characters,
 * reserved names or very long names. The extension is kept when a name is shortened. */
export function receivedName(name: string) {
  let base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  base = safeFileName(base, "file");
  if (base.length > 200) {
    const dot = base.lastIndexOf(".");
    const extension = dot > 0 && base.length - dot <= 16 ? base.slice(dot) : "";
    base = base.slice(0, 200 - extension.length).trimEnd() + extension;
  }
  return base;
}

/** Received names, made unique: "a.txt", "a (2).txt", … */
export function uniqueNames(names: string[]) {
  const taken = new Set<string>();
  return names.map((original) => {
    let name = receivedName(original);
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name, extension = dot > 0 ? name.slice(dot) : "";
    for (let number = 2; taken.has(name.toLowerCase()); number++) name = `${stem} (${number})${extension}`;
    taken.add(name.toLowerCase());
    return name;
  });
}

/** Splits a piece of a file into the pieces sent over the connection. */
export function* chunks(bytes: Uint8Array<ArrayBuffer>, size = chunkSize) {
  for (let offset = 0; offset < bytes.length; offset += size) yield bytes.subarray(offset, offset + size);
}

/** The part of a data channel that backpressure needs. */
export interface Drainable {
  bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  readyState: string;
  addEventListener(type: "bufferedamountlow" | "close", listener: () => void): void;
  removeEventListener(type: "bufferedamountlow" | "close", listener: () => void): void;
}

/** Resolves once the channel has room for more (right away if it already has). Rejects if the
 * channel closes or the signal aborts meanwhile. */
export function waitForRoom(channel: Drainable, signal?: AbortSignal, high = highWater, low = lowWater) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (channel.readyState !== "open") return Promise.reject(new Error("The connection closed."));
  if (channel.bufferedAmount <= high) return Promise.resolve();
  channel.bufferedAmountLowThreshold = low;
  return new Promise<void>((resolve, reject) => {
    const done = (error?: unknown) => {
      channel.removeEventListener("bufferedamountlow", onLow);
      channel.removeEventListener("close", onClose);
      signal?.removeEventListener("abort", onAbort);
      if (error === undefined) resolve();
      else reject(error);
    };
    const onLow = () => done();
    const onClose = () => done(new Error("The connection closed."));
    const onAbort = () => done(signal!.reason);
    channel.addEventListener("bufferedamountlow", onLow);
    channel.addEventListener("close", onClose);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Speed in MB/s (1 MB = 1024 × 1024 bytes) and seconds left, from bytes done so far. */
export function transferStats(done: number, total: number, milliseconds: number) {
  const perSecond = milliseconds > 0 ? done / (milliseconds / 1000) : 0;
  const secondsLeft = perSecond > 0 ? Math.max(0, (total - done) / perSecond) : Infinity;
  return { megabytesPerSecond: perSecond / (1024 * 1024), secondsLeft };
}

/** "about 5 s left", "about 3 min left". */
export function timeLeft(seconds: number) {
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 1) return "almost done";
  if (seconds < 90) return `about ${Math.ceil(seconds)} s left`;
  if (seconds < 90 * 60) return `about ${Math.round(seconds / 60)} min left`;
  return `about ${Math.round(seconds / 3600)} h left`;
}

/** How the two devices are connected, from the candidate types of the pair in use. Both ends
 * on "host" addresses means the same local network; anything else found by STUN is the
 * internet. There is no relay, so "relay" should never appear. */
export function describeRoute(local: string | undefined, remote: string | undefined) {
  if (!local || !remote) return "";
  if (local === "relay" || remote === "relay") return "Connected through a relay";
  if (local === "host" && remote === "host") return "Connected directly over your local network";
  return "Connected directly over the internet";
}

/** Plain messages for what can go wrong. */
export const messages = {
  noDirect: "Couldn't connect directly. Both devices need to be on networks that allow direct connections — try the same Wi-Fi.",
  noServer: "Couldn't reach Alloo's pairing server. Check your internet connection and try again.",
  wrongCode: (code: string) => `No one is sending with code ${code}. Check the number on the other device — codes stop working after 10 minutes.`,
  badCode: "Type the 6-digit code shown on the other device.",
  expired: "This link has expired, or the other device closed the page. Ask for a new code.",
  full: "Another device is already connected to this code. Ask for a new code.",
  slowDown: "Too many tries. Wait a minute and try again.",
  cancelledHere: "Transfer cancelled.",
  cancelledThere: "The other device cancelled the transfer.",
  lost: "The connection to the other device was lost.",
  noWebRtc: "This browser can't make direct connections. Try a recent Chrome, Edge, Firefox or Safari.",
};
