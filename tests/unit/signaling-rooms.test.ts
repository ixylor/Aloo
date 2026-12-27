import { describe, it, expect } from "vitest";
import {
  admit, checkMessage, claimable, closesAt, fullBucket, idleLimitMs, isCode, isRoomId, lookupRate,
  makeCode, makeRoomId, maxMessageBytes, messageRate, originAllowed, parseOrigins, takeToken,
} from "../../services/signaling/src/rooms";

/** A fake random source that returns the given 32-bit words, little-endian, in turn. */
function words(...values: number[]) {
  let next = 0;
  return (bytes: Uint8Array<ArrayBuffer>) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let offset = 0; offset + 4 <= bytes.length; offset += 4) view.setUint32(offset, values[next++ % values.length], true);
    return bytes;
  };
}

describe("room codes", () => {
  it("are six digits with leading zeros", () => {
    expect(makeCode(words(42))).toBe("000042");
    expect(makeCode(words(999_999))).toBe("999999");
    expect(makeCode(words(1_000_000))).toBe("000000");
    for (let i = 0; i < 200; i++) expect(makeCode()).toMatch(/^\d{6}$/);
  });

  it("skip values that would make some codes more likely than others", () => {
    // The top of the 32-bit range does not divide evenly into a million codes.
    expect(makeCode(words(0xffffffff, 0xfffffff0, 123))).toBe("000123");
  });

  it("room ids are 128 random bits as hex", () => {
    expect(makeRoomId(words(0x04030201))).toBe("01020304".repeat(4));
    const ids = new Set(Array.from({ length: 100 }, () => makeRoomId()));
    expect(ids.size).toBe(100);
    for (const id of ids) expect(isRoomId(id)).toBe(true);
  });

  it("checks codes and room ids strictly", () => {
    expect(isCode("012345")).toBe(true);
    for (const bad of ["12345", "1234567", "12345a", " 123456", "123 456", ""]) expect(isCode(bad), bad).toBe(false);
    expect(isRoomId("a".repeat(32))).toBe(true);
    for (const bad of ["A".repeat(32), "a".repeat(31), "g".repeat(32), "../" + "a".repeat(29)]) expect(isRoomId(bad), bad).toBe(false);
  });
});

describe("origins", () => {
  const allowed = parseOrigins(" https://alloo.app, https://www.alloo.app/ ");
  it("reads the setting", () => {
    expect(allowed).toEqual(["https://alloo.app", "https://www.alloo.app"]);
    expect(parseOrigins(undefined)).toEqual([]);
  });
  it("allows the site and pages on this computer only", () => {
    expect(originAllowed("https://alloo.app", allowed)).toBe(true);
    // Pages on this computer only when the server runs for local development.
    expect(originAllowed("http://localhost:4322", allowed, true)).toBe(true);
    expect(originAllowed("http://127.0.0.1", allowed, true)).toBe(true);
    expect(originAllowed("http://localhost:4322", allowed)).toBe(false);
    expect(originAllowed("http://127.0.0.1", allowed)).toBe(false);
    for (const bad of [null, "", "http://alloo.app", "https://alloo.app.evil.example", "https://evil.example",
      "http://localhost.evil.example", "http://localhost:4322/path", "null"]) {
      expect(originAllowed(bad, allowed), String(bad)).toBe(false);
    }
  });
});

describe("joining a room", () => {
  it("lets one sender and then one receiver in", () => {
    expect(admit([], "send")).toEqual({ ok: true });
    expect(admit(["send"], "receive")).toEqual({ ok: true });
  });
  it("refuses a receiver when nobody is sending", () => {
    expect(admit([], "receive")).toMatchObject({ ok: false, status: 404, reason: "not-found" });
  });
  it("never lets a third device in, or two of the same side", () => {
    expect(admit(["send", "receive"], "receive")).toMatchObject({ ok: false, status: 409, reason: "full" });
    expect(admit(["send", "receive"], "send")).toMatchObject({ ok: false, reason: "full" });
    expect(admit(["send"], "send")).toMatchObject({ ok: false, reason: "taken" });
  });
});

describe("messages passed between devices", () => {
  it("accepts small offer, answer, ice and bye messages", () => {
    for (const type of ["offer", "answer", "ice", "bye"]) {
      expect(checkMessage(JSON.stringify({ type, data: "x" }))).toEqual({ ok: true, type });
    }
  });
  it("refuses binary data, so file data can never go through the server", () => {
    expect(checkMessage(new ArrayBuffer(10))).toEqual({ ok: false, reason: "binary" });
  });
  it("refuses messages over 16 KB, counting UTF-8 bytes", () => {
    const pad = (n: number) => JSON.stringify({ type: "ice", pad: "x".repeat(n) });
    const base = pad(0).length;
    expect(checkMessage(pad(maxMessageBytes - base)).ok).toBe(true);
    expect(checkMessage(pad(maxMessageBytes - base + 1))).toEqual({ ok: false, reason: "too-big" });
    // 6,000 three-byte characters are 18,000 bytes, though only 6,000 string units.
    expect(checkMessage(JSON.stringify({ type: "ice", pad: "€".repeat(6000) }))).toEqual({ ok: false, reason: "too-big" });
  });
  it("refuses anything that is not a known JSON message", () => {
    expect(checkMessage("not json")).toEqual({ ok: false, reason: "not-json" });
    expect(checkMessage("[1]")).toEqual({ ok: false, reason: "not-object" });
    expect(checkMessage("null")).toEqual({ ok: false, reason: "not-object" });
    expect(checkMessage(JSON.stringify({ type: "file", data: "AAAA" }))).toEqual({ ok: false, reason: "unknown-type" });
    expect(checkMessage(JSON.stringify({ type: "peer-joined" }))).toEqual({ ok: false, reason: "unknown-type" });
  });
});

describe("rate limits", () => {
  it("allows a burst, then refills over time", () => {
    let bucket = fullBucket(messageRate, 0);
    for (let i = 0; i < messageRate.capacity; i++) {
      const step = takeToken(bucket, 0);
      expect(step.allowed).toBe(true);
      bucket = step.bucket;
    }
    expect(takeToken(bucket, 0).allowed).toBe(false);
    expect(takeToken(bucket, 100).allowed).toBe(false);
    expect(takeToken(bucket, 1000 / messageRate.perSecond).allowed).toBe(true);
  });
  it("never stores more than the burst size", () => {
    const later = takeToken({ tokens: 0, at: 0 }, 10 ** 9, lookupRate).bucket;
    expect(later.tokens).toBe(lookupRate.capacity - 1);
  });
  it("code look-ups are limited to a few tries, then one every five seconds", () => {
    let bucket = fullBucket(lookupRate, 0);
    let allowed = 0;
    for (let i = 0; i < 100; i++) {
      const step = takeToken(bucket, 0, lookupRate);
      if (step.allowed) allowed++;
      bucket = step.bucket;
    }
    expect(allowed).toBe(10);
    expect(takeToken(bucket, 4900, lookupRate).allowed).toBe(false);
    expect(takeToken(bucket, 5000, lookupRate).allowed).toBe(true);
  });
});

describe("expiry", () => {
  it("closes a room ten minutes after the last message", () => {
    expect(idleLimitMs).toBe(10 * 60 * 1000);
    expect(closesAt([], 1000)).toBe(1000 + idleLimitMs);
    expect(closesAt([5000, 9000], 1000)).toBe(9000 + idleLimitMs);
  });
  it("frees a code once it has expired", () => {
    expect(claimable(undefined, 0)).toBe(true);
    expect(claimable({ room: "a".repeat(32), expires: 100 }, 99)).toBe(false);
    expect(claimable({ room: "a".repeat(32), expires: 100 }, 100)).toBe(true);
  });
});
