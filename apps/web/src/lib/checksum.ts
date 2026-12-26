export type HashName = "crc32" | "sha1" | "sha256" | "sha512";

/** Display order, labels and hex lengths of the checksums the tool can make. */
export const hashes: readonly { name: HashName; label: string; length: number }[] = [
  { name: "crc32", label: "CRC32", length: 8 },
  { name: "sha256", label: "SHA-256", length: 64 },
  { name: "sha512", label: "SHA-512", length: 128 },
  { name: "sha1", label: "SHA-1 (older, for checking old downloads)", length: 40 },
];

/** SHA-1 is computed by the browser in one go, so the whole file must fit in memory. */
export const sha1Limit = 256 * 1024 * 1024;

/** Removes spaces and line breaks and lowercases, so "AB CD" and "abcd" are the same value. */
export function normalizeHash(value: string) {
  return value.replace(/\s+/g, "").toLowerCase();
}

/** Says which checksum a pasted value is, from its length. Returns undefined if it is not hex
 * or has a length none of the checksums use. */
export function guessHash(value: string): HashName | undefined {
  const clean = normalizeHash(value);
  if (!/^[\da-f]+$/.test(clean)) return undefined;
  return hashes.find(({ length }) => length === clean.length)?.name;
}

/** Compares an expected value with computed results. "unknown" means the value does not look
 * like any checksum; "missing" means it does, but that checksum was not made. */
export function compareHash(expected: string, results: Partial<Record<HashName, string>>) {
  const name = guessHash(expected);
  if (!name) return { state: "unknown" as const };
  const actual = results[name];
  if (actual === undefined) return { state: "missing" as const, name };
  return { state: actual === normalizeHash(expected) ? "match" as const : "different" as const, name };
}

/** Megabytes per second, with 1 MB = 1024 × 1024 bytes like the rest of the site.
 * Returns 0 before any time has passed. */
export function speed(bytes: number, milliseconds: number) {
  return milliseconds > 0 ? bytes / (1024 * 1024) / (milliseconds / 1000) : 0;
}
