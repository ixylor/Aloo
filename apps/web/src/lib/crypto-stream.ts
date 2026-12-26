/**
 * Streaming file locking, format "ALLOO2". See docs/FILE-FORMAT.md.
 * Only Web Crypto is used: PBKDF2-SHA-256 turns the password into an AES-256-GCM key,
 * and the file is sealed in chunks so no whole file is ever held in memory.
 */
import { decryptBytes, deriveKey } from "./crypto";

const encoder = new TextEncoder();
const magic = encoder.encode("ALLOO2");
const oldMagic = encoder.encode("ALLOO1");

export const formatVersion = 1;
export const defaultIterations = 600_000;
export const maxIterations = 10_000_000;
export const defaultChunkSize = 1024 * 1024;
export const minChunkSize = 1024;
export const maxChunkSize = 16 * 1024 * 1024;
export const maxNameBytes = 255;
/** Files in the old one-piece format are opened in memory, so they have a limit. */
export const oldFormatLimit = 256 * 1024 * 1024;
const saltLength = 16;
const prefixLength = 8;
const tagLength = 16;
const versionOffset = magic.length;
const iterationsOffset = versionOffset + 1;
const saltOffset = iterationsOffset + 4;
const prefixOffset = saltOffset + saltLength;
const chunkSizeOffset = prefixOffset + prefixLength;
const lengthOffset = chunkSizeOffset + 4;
export const headerLength = lengthOffset + 8;

export const lockMessages = {
  password: "That password doesn't open this file.",
  damaged: "This file is damaged or incomplete, so it can't be unlocked.",
  notAlloo: "This is not a file locked with Alloo.",
  newer: "This file was locked with a newer version of Alloo. Reload the page and try again.",
  unsupported: "This file uses settings Alloo can't open.",
  tooBig: "This file was locked with an older version of Alloo and is too big to open here (over 256 MB).",
  changed: "The file changed while it was being read. Please choose it again.",
  weakSettings: "New files need at least 600,000 password rounds.",
} as const;

export type LockProblem = keyof typeof lockMessages;

export class LockError extends Error {
  readonly code: LockProblem;
  constructor(code: LockProblem, options?: ErrorOptions) {
    super(lockMessages[code], options);
    this.name = "LockError";
    this.code = code;
  }
}

export interface StreamOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

export interface SealOptions extends StreamOptions {
  iterations?: number;
  chunkSize?: number;
}

export interface Header {
  bytes: Uint8Array<ArrayBuffer>;
  version: number;
  iterations: number;
  salt: Uint8Array<ArrayBuffer>;
  noncePrefix: Uint8Array<ArrayBuffer>;
  chunkSize: number;
  length: number;
}

const startsWith = (bytes: Uint8Array, start: Uint8Array) =>
  bytes.length >= start.length && start.every((byte, i) => byte === bytes[i]);

/** "v2" for the streaming format, "v1" for the old one-piece format, or undefined. */
export function lockedFormat(firstBytes: Uint8Array): "v1" | "v2" | undefined {
  if (startsWith(firstBytes, magic)) return "v2";
  if (startsWith(firstBytes, oldMagic)) return "v1";
  return undefined;
}

export function chunkCount(length: number, chunkSize: number) {
  return Math.max(1, Math.ceil(length / chunkSize));
}

/** Size of the locked stream for a plaintext of `length` bytes. */
export function sealedSize(length: number, chunkSize = defaultChunkSize) {
  return headerLength + length + chunkCount(length, chunkSize) * tagLength;
}

export function writeHeader(fields: Omit<Header, "bytes" | "version">): Header {
  const bytes = new Uint8Array(headerLength);
  const view = new DataView(bytes.buffer);
  bytes.set(magic);
  bytes[versionOffset] = formatVersion;
  view.setUint32(iterationsOffset, fields.iterations);
  bytes.set(fields.salt, saltOffset);
  bytes.set(fields.noncePrefix, prefixOffset);
  view.setUint32(chunkSizeOffset, fields.chunkSize);
  view.setBigUint64(lengthOffset, BigInt(fields.length));
  return { ...fields, bytes, version: formatVersion };
}

export function readHeader(data: Uint8Array): Header {
  if (!startsWith(data, magic)) throw new LockError("notAlloo");
  if (data.length < headerLength) throw new LockError("damaged");
  const bytes = Uint8Array.from(data.subarray(0, headerLength));
  const view = new DataView(bytes.buffer);
  const version = bytes[versionOffset];
  if (version !== formatVersion) throw new LockError(version > formatVersion ? "newer" : "unsupported");
  const iterations = view.getUint32(iterationsOffset);
  const chunkSize = view.getUint32(chunkSizeOffset);
  const length = view.getBigUint64(lengthOffset);
  if (iterations < 1 || iterations > maxIterations) throw new LockError("unsupported");
  if (chunkSize < minChunkSize || chunkSize > maxChunkSize) throw new LockError("unsupported");
  if (length > BigInt(Number.MAX_SAFE_INTEGER)) throw new LockError("damaged");
  return {
    bytes, version, iterations, chunkSize, length: Number(length),
    salt: bytes.slice(saltOffset, prefixOffset),
    noncePrefix: bytes.slice(prefixOffset, chunkSizeOffset),
  };
}

function chunkIv(noncePrefix: Uint8Array, index: number) {
  const iv = new Uint8Array(12);
  iv.set(noncePrefix);
  new DataView(iv.buffer).setUint32(prefixLength, index);
  return iv;
}

function chunkAad(header: Uint8Array, index: number, final: boolean) {
  const aad = new Uint8Array(header.length + 5);
  aad.set(header);
  const view = new DataView(aad.buffer);
  view.setUint32(header.length, index);
  aad[header.length + 4] = final ? 1 : 0;
  return aad;
}

const params = (header: Header, index: number, count: number): AesGcmParams => ({
  name: "AES-GCM",
  iv: chunkIv(header.noncePrefix, index),
  additionalData: chunkAad(header.bytes, index, index === count - 1),
  tagLength: tagLength * 8,
});

/** Locks a stream of bytes. Reads `plain` a chunk at a time; the result is a Blob made of parts. */
export async function sealStream(plain: Blob, password: string, opts: SealOptions = {}): Promise<Blob> {
  const iterations = opts.iterations ?? defaultIterations;
  const chunkSize = opts.chunkSize ?? defaultChunkSize;
  if (!Number.isInteger(iterations) || iterations < defaultIterations || iterations > maxIterations) {
    throw new LockError("weakSettings");
  }
  if (!Number.isInteger(chunkSize) || chunkSize < minChunkSize || chunkSize > maxChunkSize) throw new LockError("unsupported");
  const length = plain.size;
  const count = chunkCount(length, chunkSize);
  // The chunk index is 32 bits; never let it wrap (that would reuse an IV under the same key).
  if (count > 0xffff_ffff) throw new LockError("unsupported");
  const header = writeHeader({
    iterations, chunkSize, length,
    salt: crypto.getRandomValues(new Uint8Array(saltLength)),
    noncePrefix: crypto.getRandomValues(new Uint8Array(prefixLength)),
  });
  const key = await deriveKey(password, header.salt, iterations, "encrypt");
  opts.signal?.throwIfAborted();
  const read = (index: number) => plain.slice(index * chunkSize, Math.min((index + 1) * chunkSize, length)).arrayBuffer();
  const parts: Blob[] = [new Blob([header.bytes])];
  // Read the next chunk while the current one is being sealed.
  let next = read(0);
  for (let index = 0; index < count; index++) {
    const chunk = await next;
    opts.signal?.throwIfAborted();
    const expected = Math.min(chunkSize, length - index * chunkSize);
    if (chunk.byteLength !== expected) throw new LockError("changed");
    if (index + 1 < count) next = read(index + 1);
    const sealed = await crypto.subtle.encrypt(params(header, index, count), key, chunk);
    parts.push(new Blob([sealed]));
    opts.onProgress?.((index + 1) / count);
  }
  return new Blob(parts, { type: "application/octet-stream" });
}

/** Opens a stream made by sealStream. Every chunk is checked; nothing unchecked is returned. */
export async function openStream(sealed: Blob, password: string, opts: StreamOptions = {}): Promise<Blob> {
  const header = readHeader(new Uint8Array(await sealed.slice(0, headerLength).arrayBuffer()));
  const { chunkSize, length } = header;
  const count = chunkCount(length, chunkSize);
  if (count > 0xffff_ffff) throw new LockError("unsupported");
  // The length is part of every chunk's check, so a cut-off or padded file is caught here or below.
  if (sealed.size !== headerLength + length + count * tagLength) throw new LockError("damaged");
  const key = await deriveKey(password, header.salt, header.iterations, "decrypt");
  opts.signal?.throwIfAborted();
  const stride = chunkSize + tagLength;
  const read = (index: number) => {
    const start = headerLength + index * stride;
    const size = (index === count - 1 ? length - index * chunkSize : chunkSize) + tagLength;
    return sealed.slice(start, start + size).arrayBuffer();
  };
  const parts: Blob[] = [];
  let next = read(0);
  for (let index = 0; index < count; index++) {
    const chunk = await next;
    opts.signal?.throwIfAborted();
    if (index + 1 < count) next = read(index + 1);
    let opened: ArrayBuffer;
    try {
      opened = await crypto.subtle.decrypt(params(header, index, count), key, chunk);
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "OperationError") throw error;
      throw new LockError(index === 0 ? "password" : "damaged", { cause: error });
    }
    parts.push(new Blob([opened]));
    opts.onProgress?.((index + 1) / count);
  }
  return new Blob(parts, { type: "application/octet-stream" });
}

/** UTF-8 bytes of a file name, at most 255, keeping a short extension when it has to be cut. */
export function nameBytes(name: string): Uint8Array<ArrayBuffer> {
  const whole = encoder.encode(name);
  if (whole.length <= maxNameBytes) return whole;
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : "";
  const stem = [...name.slice(0, name.length - extension.length)];
  let bytes = encoder.encode(stem.join("") + extension);
  while (bytes.length > maxNameBytes) {
    stem.pop();
    bytes = encoder.encode(stem.join("") + extension);
  }
  return bytes;
}

const unsafeInName = /[\u0000-\u001f\u007f-\u009f<>:"/\\|?*\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/** Makes a stored name safe to save: no folders, control or direction characters, or reserved names. */
export function safeFileName(name: string, fallback = "unlocked-file") {
  let clean = name.normalize("NFC").replace(unsafeInName, "_").replace(/^[\s.]+|[\s.]+$/g, "");
  const stem = clean.split(".")[0].trimEnd();
  if (/^(con|prn|aux|nul|com[\d\u00b9\u00b2\u00b3]|lpt[\d\u00b9\u00b2\u00b3])$/i.test(stem)) clean = "_" + clean;
  return clean || fallback;
}

/** The name to save an old-format file under: its own name without ".alloo". */
export function unlockedName(lockedName: string) {
  const stripped = lockedName.replace(/\.alloo$/i, "");
  return safeFileName(stripped === lockedName ? "unlocked-" + lockedName : stripped);
}

/** Locks a file. The original name is stored inside the locked part, never in the clear. */
export function encryptFile(file: Blob, name: string, password: string, opts: SealOptions = {}) {
  const stored = nameBytes(name);
  const prefix = new Uint8Array(2 + stored.length);
  new DataView(prefix.buffer).setUint16(0, stored.length);
  prefix.set(stored, 2);
  return sealStream(new Blob([prefix, file]), password, opts);
}

export interface Unlocked {
  blob: Blob;
  /** The stored original name, made safe to save. Missing for old-format files. */
  name?: string;
}

/** Unlocks a file in either format. Errors are LockErrors with plain messages. */
export async function decryptFile(file: Blob, password: string, opts: StreamOptions = {}): Promise<Unlocked> {
  const kind = lockedFormat(new Uint8Array(await file.slice(0, magic.length).arrayBuffer()));
  if (!kind) throw new LockError("notAlloo");
  if (kind === "v1") {
    if (file.size > oldFormatLimit) throw new LockError("tooBig");
    try {
      const opened = await decryptBytes(new Uint8Array(await file.arrayBuffer()), password);
      opts.onProgress?.(1);
      return { blob: new Blob([opened], { type: "application/octet-stream" }) };
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (/unsupported/i.test(message)) throw new LockError("unsupported", { cause: error });
      if (/password/i.test(message)) throw new LockError("password", { cause: error });
      throw new LockError("damaged", { cause: error });
    }
  }
  const plain = await openStream(file, password, opts);
  const start = new Uint8Array(await plain.slice(0, 2 + maxNameBytes).arrayBuffer());
  if (start.length < 2) throw new LockError("damaged");
  const size = new DataView(start.buffer).getUint16(0);
  if (size > maxNameBytes || 2 + size > start.length) throw new LockError("damaged");
  let name: string;
  try {
    name = new TextDecoder("utf-8", { fatal: true }).decode(start.subarray(2, 2 + size));
  } catch (error) {
    throw new LockError("damaged", { cause: error });
  }
  return { blob: plain.slice(2 + size, plain.size, "application/octet-stream"), name: safeFileName(name) };
}
