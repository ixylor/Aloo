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
/** Most bytes in one go: 50 GB (1 GB = 1024³ bytes). */
export const maxTransferBytes = 50 * 1024 ** 3;
/** Largest text message sent between the devices; small enough for every browser. */
export const maxControlBytes = 16 * 1024;
/** The sender stays at most this far ahead of what the receiver has stored and checked, so a
 * slow receiver never piles up data in memory. */
export const receiveWindow = 32 * 1024 * 1024;

/** The size of each data piece: 64 KB, or less if the connection only takes smaller messages. */
export function pieceSize(maxMessageSize: number | null | undefined) {
  if (!maxMessageSize) return chunkSize;
  return Math.max(16 * 1024, Math.min(chunkSize, maxMessageSize));
}

/** "" when these files can be sent in one go, otherwise a plain message saying why not. */
export function checkTransfer(files: readonly FileInfo[]) {
  if (!files.length) return messages.noFiles;
  if (files.length > maxFiles) return messages.tooMany;
  if (files.reduce((sum, file) => sum + file.size, 0) > maxTransferBytes) return messages.tooBig;
  return "";
}

// ---- Making sure the files go to the right device. ----

/** Short, common words that are easy to read out and tell apart. Four of them (32 bits) are
 * shown on both devices; if they match, nobody sits between the two. */
export const wordList = [
  "apple", "arrow", "aunt", "baby", "bag", "ball", "band", "bank", "barn", "basket", "bath", "beach",
  "bean", "bear", "bed", "bee", "bell", "belt", "bench", "bike", "bird", "boat", "bone", "book",
  "boot", "bottle", "bowl", "box", "bread", "brick", "bridge", "brush", "bucket", "bus", "butter", "cake",
  "camel", "camera", "candle", "cap", "car", "card", "carpet", "carrot", "cat", "chair", "chalk", "cheese",
  "cherry", "chess", "hen", "circle", "clock", "cloud", "coat", "coffee", "coin", "comb", "cook", "corn",
  "cotton", "cow", "crab", "crow", "cup", "cart", "daisy", "desk", "dog", "doll", "door", "dragon",
  "drum", "duck", "eagle", "earth", "egg", "eight", "engine", "eye", "face", "fan", "farm", "fern",
  "fence", "field", "fish", "five", "flag", "flower", "flute", "fog", "foot", "forest", "fork", "fox",
  "frog", "fruit", "garden", "gate", "ghost", "gift", "glass", "glove", "goat", "gold", "grape", "grass",
  "guitar", "hammer", "hand", "hat", "heart", "hill", "honey", "horse", "house", "ice", "ink", "island",
  "jacket", "jam", "jar", "jelly", "juice", "kettle", "key", "king", "kite", "kitten", "knife", "ladder",
  "lake", "lamp", "leaf", "lemon", "letter", "lion", "lock", "mango", "map", "market", "milk", "mirror",
  "money", "monkey", "moon", "mouse", "mud", "nail", "needle", "nest", "net", "nine", "nose", "nut",
  "ocean", "onion", "orange", "owl", "paint", "pan", "paper", "parrot", "pearl", "pen", "pencil", "pepper",
  "piano", "pig", "pillow", "pin", "pipe", "plate", "pocket", "pond", "potato", "pot", "puppy", "queen",
  "rabbit", "radio", "rain", "ribbon", "rice", "ring", "river", "road", "robot", "rock", "roof", "rope",
  "rose", "salt", "sand", "saucer", "school", "seed", "seven", "sheep", "shell", "ship", "shirt", "shoe",
  "silver", "sink", "six", "skirt", "snail", "snake", "snow", "soap", "sock", "sofa", "spoon", "star",
  "stone", "sugar", "sun", "swan", "table", "tail", "tea", "teeth", "tent", "three", "tiger", "toast",
  "tomato", "tooth", "towel", "tower", "toy", "train", "tree", "truck", "turtle", "two", "igloo", "van",
  "vase", "wall", "watch", "water", "whale", "wheel", "window", "wing", "wolf", "wool", "yarn", "zebra",
  "kiwi", "lily", "plum", "zoo",
];

/** The SHA-256 DTLS fingerprint in a connection description, in capitals ("" if none). */
export function fingerprintOf(sdp: string) {
  return /^a=fingerprint:sha-256 ((?:[0-9a-f]{2}:){31}[0-9a-f]{2})\s*$/im.exec(sdp)?.[1].toUpperCase() ?? "";
}

/** Bytes in a fingerprint made with each hash browsers use for DTLS certificates. */
const fingerprintBytes: Record<string, number> = { "sha-1": 20, "sha-224": 28, "sha-256": 32, "sha-384": 48, "sha-512": 64 };

/** Every DTLS fingerprint in a connection description, as "sha-256 AB:CD:…", without repeats and
 * in a fixed order, joined with ","; "" if there is none. Lines may be for the whole description
 * or for one part of it, and lines may end in CRLF or LF. Both devices get the same text from the
 * same description, whichever hash the browser used. */
export function fingerprintsOf(sdp: string) {
  const found = new Set<string>();
  for (const [, algorithm, value] of sdp.matchAll(/^a=fingerprint:([a-z0-9-]+)[ \t]+([0-9a-f:]+)[ \t]*\r?$/gim)) {
    const name = algorithm.toLowerCase();
    const bytes = fingerprintBytes[name];
    if (bytes && new RegExp(`^(?:[0-9a-f]{2}:){${bytes - 1}}[0-9a-f]{2}$`, "i").test(value)) found.add(`${name} ${value.toUpperCase()}`);
  }
  return [...found].sort().join(",");
}

/** Four words from both devices' fingerprints, sender's first, so both devices show the same
 * words exactly when they are talking to each other directly. */
export async function verificationWords(senderFingerprint: string, receiverFingerprint: string) {
  if (!senderFingerprint || !receiverFingerprint) throw new Error("Missing fingerprint.");
  const text = `alloo-send-files-v2|${senderFingerprint}|${receiverFingerprint}`;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(digest.subarray(0, 4), (byte) => wordList[byte]).join(" ");
}

const systems = ["iPad", "iPhone", "Android phone", "Android tablet", "Chromebook", "Windows computer", "Mac", "Linux computer", "Unknown device"];
const browsers = ["Samsung Internet", "Edge", "Opera", "Firefox", "Chrome", "Safari", "unknown browser"];

/** A rough description of a device from the text its browser sends about itself: "Android phone · Chrome". */
export function describeDevice(browserText: string) {
  const system = /iPad/.test(browserText) ? "iPad"
    : /iPhone|iPod/.test(browserText) ? "iPhone"
    : /Android/.test(browserText) ? (/Mobile/.test(browserText) ? "Android phone" : "Android tablet")
    : /CrOS/.test(browserText) ? "Chromebook"
    : /Windows/.test(browserText) ? "Windows computer"
    : /Macintosh|Mac OS X/.test(browserText) ? "Mac"
    : /Linux|X11/.test(browserText) ? "Linux computer"
    : "Unknown device";
  const browser = /SamsungBrowser/.test(browserText) ? "Samsung Internet"
    : /Edg(?:e|A|iOS)?\//.test(browserText) ? "Edge"
    : /OPR\/|Opera/.test(browserText) ? "Opera"
    : /Firefox\/|FxiOS/.test(browserText) ? "Firefox"
    : /CriOS|Chrome\/|Chromium/.test(browserText) ? "Chrome"
    : /Version\/.*Safari\//.test(browserText) ? "Safari"
    : "unknown browser";
  return `${system} · ${browser}`;
}

/** Only descriptions this page could have made are shown, never other text from the other device. */
export function isDeviceDescription(text: string) {
  const [system, browser, ...rest] = text.split(" · ");
  return !rest.length && systems.includes(system) && browsers.includes(browser);
}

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
  | { t: "hello"; device: string }
  | { t: "list"; files: FileInfo[]; count?: number; bytes?: number }
  | { t: "more"; files: FileInfo[] }
  | { t: "accept" }
  | { t: "decline" }
  | { t: "reject" }
  | { t: "ack"; n: number }
  | { t: "file"; i: number; name: string; size: number }
  | { t: "end"; i: number; sha256: string }
  | { t: "checked"; i: number; ok: boolean }
  | { t: "done" }
  | { t: "cancel" }
  | { t: "cancel-ack" };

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
  const files = () => Array.isArray(value.files) && value.files.length <= maxFiles && value.files.every(isInfo)
    ? (value.files as FileInfo[]).map(({ name, size }) => ({ name, size })) : null;
  switch (value.t) {
    case "hello":
      return typeof value.device === "string" && isDeviceDescription(value.device) ? { t: "hello", device: value.device } : null;
    case "list": {
      const list = files();
      if (!list) return null;
      if (value.count === undefined && value.bytes === undefined) return { t: "list", files: list };
      const { count, bytes } = value;
      if (!Number.isSafeInteger(count) || (count as number) < Math.max(1, list.length) || (count as number) > maxFiles) return null;
      if (!isSize(bytes) || bytes > maxTransferBytes || list.reduce((sum, file) => sum + file.size, 0) > bytes) return null;
      return { t: "list", files: list, count: count as number, bytes };
    }
    case "more": {
      const list = files();
      return list ? { t: "more", files: list } : null;
    }
    case "ack":
      return isSize(value.n) && value.n <= maxTransferBytes ? { t: "ack", n: value.n } : null;
    case "accept":
    case "decline":
    case "reject":
      return { t: value.t };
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
    case "cancel-ack":
      return { t: value.t };
    default:
      return null;
  }
}

/** A name that is safe to save a received file under: no folders, control characters,
 * reserved names or very long names. The extension is kept when a name is shortened. */
export function receivedName(name: string) {
  let base = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  // Invisible characters could hide part of a name, such as a second extension.
  base = safeFileName(base.replace(/[\u00ad\u180e\u200b-\u200d\u2060-\u2064\ufeff\ufff9-\ufffb]/g, "_"), "file");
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

/** The whole file list as messages that each fit in 16 KB: a "list" with the
 * number of files and total size up front, then "more" for the rest. */
export function listMessages(files: readonly FileInfo[]): Control[] {
  const encoder = new TextEncoder();
  const budget = maxControlBytes - 128;
  const batches: FileInfo[][] = [[]];
  let used = 0;
  for (const { name, size } of files) {
    const cost = encoder.encode(JSON.stringify({ name, size })).length + 1;
    if (used + cost > budget && batches[batches.length - 1].length) {
      batches.push([]);
      used = 0;
    }
    batches[batches.length - 1].push({ name, size });
    used += cost;
  }
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  return batches.map((batch, index) => index === 0
    ? { t: "list", files: batch, count: files.length, bytes } : { t: "more", files: batch });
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

/** The part of a data channel that closing after a last message needs. */
export interface Closable {
  bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  readyState: string;
  addEventListener(type: "bufferedamountlow" | "close" | "message", listener: (event: { data?: unknown }) => void): void;
  removeEventListener(type: "bufferedamountlow" | "close" | "message", listener: (event: { data?: unknown }) => void): void;
}

/** Longest wait for a last message to leave this device while data sent before it is still on its way. */
export const flushTimeout = 20_000;
/** Longest wait, once it has left, for the other device to say it got it or to close the connection. */
export const answerTimeout = 3000;

/** Closes the connection once a last message (cancel, turned away) has reached the other device:
 * first everything queued must have left this device, then the other device says it got the
 * cancel, sends its own, or closes the connection. Each wait is limited, so this never hangs. */
export function closeWhenDelivered(channel: Closable, close: () => void, flushMs = flushTimeout, answerMs = answerTimeout) {
  if (channel.readyState !== "open") return close();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const done = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    channel.removeEventListener("bufferedamountlow", onLow);
    channel.removeEventListener("message", onMessage);
    channel.removeEventListener("close", done);
    close();
  };
  const sent = () => {
    channel.removeEventListener("bufferedamountlow", onLow);
    clearTimeout(timer);
    timer = setTimeout(done, answerMs);
  };
  const onLow = () => {
    if (channel.bufferedAmount === 0) sent();
  };
  const onMessage = (event: { data?: unknown }) => {
    if (typeof event.data !== "string") return;
    const message = parseControl(event.data);
    if (message?.t === "cancel-ack" || message?.t === "cancel") done();
  };
  channel.addEventListener("message", onMessage);
  channel.addEventListener("close", done);
  if (channel.bufferedAmount === 0) return sent();
  channel.bufferedAmountLowThreshold = 0;
  channel.addEventListener("bufferedamountlow", onLow);
  timer = setTimeout(done, flushMs);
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

/** True for the errors browsers give when a chosen file can no longer be read (it was moved,
 * deleted or changed after it was chosen). */
export function isFileReadError(error: unknown) {
  return typeof error === "object" && error !== null
    && ["NotReadableError", "NotFoundError"].includes((error as { name?: unknown }).name as string);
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
  notChecked: "Couldn't check the connection to the other device. Try again.",
  unreadable: "Couldn't read a file to send it. Choose the files again.",
  sendFailed: "Something went wrong while sending. Try again.",
  noWebRtc: "This browser can't make direct connections. Try a recent Chrome, Edge, Firefox or Safari.",
  noFiles: "Choose at least one file.",
  tooBig: "Send files can send up to 50 GB at a time. Choose fewer or smaller files.",
  tooMany: "Send files can send up to 10,000 files at a time. Choose fewer files.",
  changed: "Failed: the file changed on the way",
  locked: "This code was tried too many times. Ask for a new code.",
  turnedAway: "That device was turned away. Here is a new code.",
  notAccepted: "The sending device didn't accept this connection. Ask for a new code.",
  declinedThere: "The other device chose not to receive the files.",
  declinedHere: "You chose not to receive the files.",
};
