import { describe, it, expect } from "vitest";
import {
  checkTransfer, chunkSize, describeDevice, encodeControl, fingerprintOf, isDeviceDescription, listMessages, maxControlBytes,
  maxFiles, maxTransferBytes, messages, parseControl, pieceSize, receivedName, receiveWindow, verificationWords, wordList,
  type Control,
} from "../../apps/web/src/lib/send-files";

const fpA = "AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89";
const fpB = "01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF";

describe("verification words", () => {
  it("come from a list of 256 different short words", () => {
    expect(wordList.length).toBe(256);
    expect(new Set(wordList).size).toBe(256);
    for (const word of wordList) expect(word, word).toMatch(/^[a-z]{3,6}$/);
  });
  it("read the DTLS fingerprint from a connection description", () => {
    const sdp = `v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\na=group:BUNDLE 0\r\na=fingerprint:sha-256 ${fpA.toLowerCase()}\r\nm=application 9\r\n`;
    expect(fingerprintOf(sdp)).toBe(fpA);
    expect(fingerprintOf("v=0\r\n")).toBe("");
    expect(fingerprintOf("a=fingerprint:sha-256 zz:yy\r\n")).toBe("");
  });
  it("are the same on both devices, and change when either fingerprint changes", async () => {
    const words = await verificationWords(fpA, fpB);
    expect(words.split(" ")).toHaveLength(4);
    for (const word of words.split(" ")) expect(wordList).toContain(word);
    expect(await verificationWords(fpA, fpB)).toBe(words);
    expect(await verificationWords(fpB, fpA)).not.toBe(words);
    expect(await verificationWords(fpA, fpA)).not.toBe(words);
  });
  it("refuse to make words without both fingerprints", async () => {
    await expect(verificationWords("", fpB)).rejects.toThrow();
  });
});

describe("the receiving device's description", () => {
  const cases: [string, string][] = [
    ["Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36", "Android phone · Chrome"],
    ["Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Safari/537.36", "Android tablet · Samsung Internet"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1", "iPhone · Safari"],
    ["Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0 Mobile/15E148 Safari/604.1", "iPad · Chrome"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0", "Windows computer · Edge"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/130.0.0.0 Safari/537.36", "Windows computer · Chrome"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:128.0) Gecko/20100101 Firefox/128.0", "Mac · Firefox"],
    ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/114.0", "Linux computer · Opera"],
    ["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36", "Chromebook · Chrome"],
    ["curl/8.0", "Unknown device · unknown browser"],
    ["", "Unknown device · unknown browser"],
  ];
  it("is rough and plain", () => {
    for (const [text, expected] of cases) expect(describeDevice(text), text).toBe(expected);
  });
  it("only a known description is shown, never text the other device made up", () => {
    for (const [, description] of cases) expect(isDeviceDescription(description)).toBe(true);
    for (const bad of ["Your bank's phone", "Android phone · Chrome ", "<b>Mac</b> · Safari", "", "iPhone"]) {
      expect(isDeviceDescription(bad), bad).toBe(false);
    }
    expect(parseControl(JSON.stringify({ t: "hello", device: "Your bank's phone" }))).toBeNull();
    expect(parseControl(JSON.stringify({ t: "hello", device: "iPhone · Safari" }))).toEqual({ t: "hello", device: "iPhone · Safari" });
  });
});

describe("new transfer messages", () => {
  const all: Control[] = [
    { t: "hello", device: "Mac · Safari" },
    { t: "list", files: [{ name: "a", size: 1 }], count: 2, bytes: 3 },
    { t: "more", files: [{ name: "b", size: 2 }] },
    { t: "accept" },
    { t: "decline" },
    { t: "reject" },
    { t: "ack", n: 1024 },
  ];
  it("survive a round trip", () => {
    for (const message of all) expect(parseControl(encodeControl(message))).toEqual(message);
  });
  it("refuse impossible totals and counts", () => {
    for (const bad of [
      { t: "list", files: [{ name: "a", size: 1 }], count: 0, bytes: 1 },
      { t: "list", files: [{ name: "a", size: 1 }], count: maxFiles + 1, bytes: 1 },
      { t: "list", files: [{ name: "a", size: 5 }], count: 1, bytes: 4 },
      { t: "list", files: [], count: 1, bytes: maxTransferBytes + 1 },
      { t: "ack", n: -1 },
      { t: "ack", n: "5" },
    ]) expect(parseControl(JSON.stringify(bad)), JSON.stringify(bad)).toBeNull();
  });
});

describe("limits on one transfer", () => {
  it("allow up to 50 GB and 10,000 files, with a plain message past that", () => {
    expect(maxTransferBytes).toBe(50 * 1024 ** 3);
    expect(checkTransfer([{ name: "a", size: maxTransferBytes }])).toBe("");
    expect(checkTransfer([{ name: "a", size: maxTransferBytes }, { name: "b", size: 1 }])).toBe(messages.tooBig);
    expect(messages.tooBig).toMatch(/50 GB/);
    expect(checkTransfer(Array.from({ length: maxFiles + 1 }, () => ({ name: "a", size: 0 })))).toBe(messages.tooMany);
    expect(checkTransfer([])).not.toBe("");
  });
  it("announce the whole list up front in messages small enough for any browser", () => {
    const files = Array.from({ length: maxFiles }, (_, i) => ({ name: `${"folder/".repeat(20)}file ${i}.jpg`, size: i }));
    const parts = listMessages(files);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]).toMatchObject({ t: "list", count: maxFiles, bytes: files.reduce((sum, file) => sum + file.size, 0) });
    for (const part of parts.slice(1)) expect(part.t).toBe("more");
    for (const part of parts) expect(new TextEncoder().encode(encodeControl(part)).length).toBeLessThanOrEqual(maxControlBytes);
    expect(parts.flatMap((part) => (part as { files: unknown[] }).files)).toEqual(files);
    for (const part of parts) expect(parseControl(encodeControl(part))).toEqual(part);
  });
  it("send data pieces no bigger than the connection allows", () => {
    expect(pieceSize(undefined)).toBe(chunkSize);
    expect(pieceSize(262144)).toBe(chunkSize);
    expect(pieceSize(32 * 1024)).toBe(32 * 1024);
    expect(pieceSize(100)).toBe(16 * 1024);
  });
  it("keep a slow receiver from being flooded", () => {
    expect(receiveWindow).toBe(32 * 1024 * 1024);
  });
});

describe("more received name checks", () => {
  it("remove invisible characters that could hide the real extension", () => {
    expect(receivedName("report\u200b.pdf\u2060.exe")).toBe("report_.pdf_.exe");
    expect(receivedName("\ufeffa.txt")).toBe("_a.txt");
    expect(receivedName("photo.jpg\u202e\u2066gpj.exe")).toBe("photo.jpg__gpj.exe");
  });
  it("say plainly when a file changed on the way", () => {
    expect(messages.changed).toBe("Failed: the file changed on the way");
  });
});
