import { describe, it, expect } from "vitest";
import { fingerprintsOf, isFileReadError, messages, verificationWords, wordList } from "../../apps/web/src/lib/send-files";

const hex = (bytes: number, seed: number) =>
  Array.from({ length: bytes }, (_, i) => ((i * 37 + seed) & 255).toString(16).padStart(2, "0")).join(":");
const sha256 = hex(32, 1), sha384 = hex(48, 2), sha512 = hex(64, 3);

// The shape of an offer from Chrome: the fingerprint is given for the data part (media level).
const chromeOffer = [
  "v=0", "o=- 4611731400430051336 2 IN IP4 127.0.0.1", "s=-", "t=0 0", "a=group:BUNDLE 0", "a=extmap-allow-mixed",
  "a=msid-semantic: WMS", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0",
  "a=candidate:1 1 udp 2113937151 192.168.1.20 54321 typ host generation 0 network-cost 999",
  "a=ice-ufrag:aBcD", "a=ice-pwd:0123456789abcdefghijklmn", "a=ice-options:trickle",
  `a=fingerprint:sha-256 ${sha256.toUpperCase()}`, "a=setup:actpass", "a=mid:0", "a=sctp-port:5000",
  "a=max-message-size:262144", "",
].join("\r\n");

// The shape of an answer from Firefox: the fingerprint is given for the whole description.
const firefoxAnswer = [
  "v=0", "o=mozilla...THIS_IS_SDPARTA-99.0 6731259213153349386 0 IN IP4 0.0.0.0", "s=-", "t=0 0",
  `a=fingerprint:sha-256 ${sha256.toUpperCase()}`, "a=group:BUNDLE 0", "a=ice-options:trickle", "a=msid-semantic:WMS *",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel", "c=IN IP4 0.0.0.0", "a=sendrecv", "a=ice-pwd:abc", "a=ice-ufrag:def",
  "a=mid:0", "a=setup:active", "a=sctp-port:5000", "a=max-message-size:1073741823", "",
].join("\r\n");

describe("reading DTLS fingerprints from a connection description", () => {
  it("reads Chrome's media-level line and Firefox's session-level line the same way", () => {
    expect(fingerprintsOf(chromeOffer)).toBe(`sha-256 ${sha256.toUpperCase()}`);
    expect(fingerprintsOf(firefoxAnswer)).toBe(`sha-256 ${sha256.toUpperCase()}`);
  });
  it("accepts SHA-384 and SHA-512 and keeps the hash name", () => {
    expect(fingerprintsOf(`a=fingerprint:sha-384 ${sha384}\r\n`)).toBe(`sha-384 ${sha384.toUpperCase()}`);
    expect(fingerprintsOf(`a=fingerprint:SHA-512 ${sha512}\n`)).toBe(`sha-512 ${sha512.toUpperCase()}`);
    expect(fingerprintsOf(`a=fingerprint:sha-256 ${sha256}`)).toBe(`sha-256 ${sha256.toUpperCase()}`);
  });
  it("reads the same text with CRLF or LF line ends, and drops repeated lines", () => {
    expect(fingerprintsOf(chromeOffer.replace(/\r\n/g, "\n"))).toBe(fingerprintsOf(chromeOffer));
    const twice = `a=fingerprint:sha-256 ${sha256}\r\nm=application 9\r\na=fingerprint:sha-256 ${sha256.toUpperCase()}\r\n`;
    expect(fingerprintsOf(twice)).toBe(`sha-256 ${sha256.toUpperCase()}`);
  });
  it("lists several fingerprints in a fixed order, whatever order they come in", () => {
    const a = `a=fingerprint:sha-512 ${sha512}\r\na=fingerprint:sha-256 ${sha256}\r\n`;
    const b = `a=fingerprint:sha-256 ${sha256}\r\na=fingerprint:sha-512 ${sha512}\r\n`;
    expect(fingerprintsOf(a)).toBe(fingerprintsOf(b));
    expect(fingerprintsOf(a)).toBe(`sha-256 ${sha256.toUpperCase()},sha-512 ${sha512.toUpperCase()}`);
  });
  it("ignores missing, malformed, wrong-length and unknown fingerprints", () => {
    expect(fingerprintsOf("")).toBe("");
    expect(fingerprintsOf("v=0\r\ns=-\r\n")).toBe("");
    expect(fingerprintsOf("a=fingerprint:sha-256 zz:yy\r\n")).toBe("");
    expect(fingerprintsOf(`a=fingerprint:sha-384 ${sha256}\r\n`)).toBe("");
    expect(fingerprintsOf(`a=fingerprint:sha-256 ${sha256}:00\r\n`)).toBe("");
    expect(fingerprintsOf(`a=fingerprint:md5 ${hex(16, 4)}\r\n`)).toBe("");
    expect(fingerprintsOf(`x a=fingerprint:sha-256 ${sha256}\r\n`)).toBe("");
  });
});

describe("words from both devices' fingerprints", () => {
  it("are the same on both devices, each reading its own and the other's description", async () => {
    const senderLocal = fingerprintsOf(chromeOffer);
    const receiverRemote = fingerprintsOf(chromeOffer.replace(/\r\n/g, "\n"));
    const other = `a=fingerprint:sha-384 ${sha384}\r\n`;
    const onSender = await verificationWords(senderLocal, fingerprintsOf(other));
    const onReceiver = await verificationWords(receiverRemote, fingerprintsOf(other.toUpperCase().replace("A=FINGERPRINT", "a=fingerprint")));
    expect(onSender).toBe(onReceiver);
    for (const word of onSender.split(" ")) expect(wordList).toContain(word);
  });
  it("change when the hash name changes, even with the same digits", async () => {
    const digits = hex(32, 9);
    const a = await verificationWords(`sha-256 ${digits.toUpperCase()}`, "sha-256 X");
    const b = await verificationWords(`sha-384 ${digits.toUpperCase()}`, "sha-256 X");
    expect(a).not.toBe(b);
  });
  it("are refused when either device's fingerprint is missing", async () => {
    await expect(verificationWords(fingerprintsOf(chromeOffer), fingerprintsOf("v=0\r\n"))).rejects.toThrow();
  });
});

describe("telling a file that can't be read from other problems", () => {
  it("only the browsers' file-read errors count", () => {
    expect(isFileReadError(new DOMException("gone", "NotReadableError"))).toBe(true);
    expect(isFileReadError(new DOMException("gone", "NotFoundError"))).toBe(true);
    expect(isFileReadError(new Error("Missing fingerprint."))).toBe(false);
    expect(isFileReadError(new DOMException("stopped", "AbortError"))).toBe(false);
    expect(isFileReadError(undefined)).toBe(false);
    expect(messages.unreadable).not.toBe(messages.notChecked);
  });
});
