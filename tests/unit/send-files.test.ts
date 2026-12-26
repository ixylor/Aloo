import { describe, it, expect } from "vitest";
import {
  chunks, chunkSize, cleanCode, describeRoute, devSignalUrl, encodeControl, highWater, iceServers, lowWater,
  messages, parseControl, productionSignalUrl, receivedName, roomFromHash, signalUrl, timeLeft, transferStats,
  uniqueNames, waitForRoom, type Control, type Drainable,
} from "../../apps/web/src/lib/send-files";

describe("pairing server address", () => {
  it("uses the build setting, then the local server for local pages, then the real one", () => {
    expect(signalUrl("https://pair.example/", "alloo.app")).toBe("https://pair.example");
    expect(signalUrl(undefined, "localhost")).toBe(devSignalUrl);
    expect(signalUrl("", "127.0.0.1")).toBe(devSignalUrl);
    expect(signalUrl(undefined, "alloo.app")).toBe(productionSignalUrl);
    expect(signalUrl(undefined, "localhost.evil.example")).toBe(productionSignalUrl);
  });
  it("uses public STUN servers only, with no relay", () => {
    expect(iceServers.map(({ urls }) => urls)).toEqual(["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"]);
    expect(JSON.stringify(iceServers)).not.toMatch(/turn|credential/i);
  });
});

describe("codes and links", () => {
  it("accepts six digits, with a space or dash in the middle", () => {
    expect(cleanCode("123456")).toBe("123456");
    expect(cleanCode(" 123 456 ")).toBe("123456");
    expect(cleanCode("123-456")).toBe("123456");
    for (const bad of ["12345", "1234567", "12a456", "", "١٢٣٤٥٦"]) expect(cleanCode(bad), bad).toBe("");
  });
  it("reads the room id from a link", () => {
    const id = "0123456789abcdef0123456789abcdef";
    expect(roomFromHash(`#room=${id}`)).toBe(id);
    expect(roomFromHash(`room=${id}`)).toBe(id);
    expect(roomFromHash("#room=../../x")).toBe("");
    expect(roomFromHash("#room=" + id.toUpperCase())).toBe("");
    expect(roomFromHash("")).toBe("");
  });
});

describe("transfer messages", () => {
  const all: Control[] = [
    { t: "list", files: [{ name: "a.txt", size: 3 }, { name: "photos/b.jpg", size: 0 }] },
    { t: "file", i: 0, name: "a.txt", size: 3 },
    { t: "end", i: 0, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" },
    { t: "checked", i: 0, ok: true },
    { t: "done" },
    { t: "cancel" },
  ];
  it("survive a round trip", () => {
    for (const message of all) expect(parseControl(encodeControl(message))).toEqual(message);
  });
  it("drop unknown fields", () => {
    expect(parseControl(JSON.stringify({ t: "list", files: [{ name: "a", size: 1, path: "/etc" }], extra: 1 })))
      .toEqual({ t: "list", files: [{ name: "a", size: 1 }] });
  });
  it("refuse anything malformed from the other device", () => {
    const bad = [
      "", "nope", "null", "[]", "{}", '{"t":"unknown"}',
      '{"t":"file","i":-1,"name":"a","size":1}',
      '{"t":"file","i":1.5,"name":"a","size":1}',
      '{"t":"file","i":0,"name":"a","size":-1}',
      '{"t":"file","i":0,"name":"a","size":1e300}',
      '{"t":"file","i":0,"name":5,"size":1}',
      `{"t":"file","i":0,"name":"${"a".repeat(2000)}","size":1}`,
      '{"t":"file","i":99999999,"name":"a","size":1}',
      '{"t":"end","i":0,"sha256":"XYZ"}',
      `{"t":"end","i":0,"sha256":"${"A".repeat(64)}"}`,
      '{"t":"checked","i":0,"ok":"yes"}',
      '{"t":"list","files":"a"}',
      '{"t":"list","files":[{"name":"a"}]}',
    ];
    for (const text of bad) expect(parseControl(text), text).toBeNull();
  });
});

describe("received file names", () => {
  it("drop folders and unsafe characters", () => {
    expect(receivedName("photos/2024/trip.jpg")).toBe("trip.jpg");
    expect(receivedName("..\\..\\Windows\\system.ini")).toBe("system.ini");
    expect(receivedName("../../etc/passwd")).toBe("passwd");
    expect(receivedName('a<b>c:"d|e?f*.txt')).toBe("a_b_c__d_e_f_.txt");
    expect(receivedName("tab\there\u0000.txt")).toBe("tab_here_.txt");
    expect(receivedName("evil\u202Etxt.exe")).toBe("evil_txt.exe");
  });
  it("never give an empty, hidden or reserved name", () => {
    expect(receivedName("")).toBe("file");
    expect(receivedName("photos/")).toBe("file");
    expect(receivedName("...")).toBe("file");
    expect(receivedName(".bashrc")).toBe("bashrc");
    expect(receivedName("CON.txt")).toBe("_CON.txt");
    expect(receivedName("nul")).toBe("_nul");
  });
  it("shorten very long names but keep the extension", () => {
    const name = receivedName("x".repeat(400) + ".pdf");
    expect(name.length).toBe(200);
    expect(name.endsWith("x.pdf")).toBe(true);
  });
  it("make each name unique, ignoring case", () => {
    expect(uniqueNames(["a/report.pdf", "b/report.pdf", "REPORT.pdf", "notes"])).toEqual(["report.pdf", "report (2).pdf", "REPORT (3).pdf", "notes"]);
  });
});

describe("splitting data into pieces", () => {
  it("makes 64 KB pieces that cover every byte once", () => {
    const bytes = new Uint8Array(chunkSize * 2 + 10).map((_, i) => i & 255);
    const pieces = [...chunks(bytes)];
    expect(pieces.map((piece) => piece.length)).toEqual([chunkSize, chunkSize, 10]);
    expect(pieces[2][0]).toBe(bytes[chunkSize * 2]);
    expect([...chunks(new Uint8Array(0))]).toEqual([]);
  });
});

/** A stand-in data channel whose buffer drains when told to. */
function fakeChannel(buffered: number) {
  const listeners = new Map<string, Set<() => void>>();
  const channel: Drainable & { drain(to: number): void; close(): void; count(): number } = {
    bufferedAmount: buffered,
    bufferedAmountLowThreshold: 0,
    readyState: "open",
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    drain(to) {
      channel.bufferedAmount = to;
      if (to <= channel.bufferedAmountLowThreshold) for (const listener of [...(listeners.get("bufferedamountlow") ?? [])]) listener();
    },
    close() {
      channel.readyState = "closed";
      for (const listener of [...(listeners.get("close") ?? [])]) listener();
    },
    count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
  return channel;
}

describe("backpressure", () => {
  it("sends right away while the buffer is below the high mark", async () => {
    await expect(waitForRoom(fakeChannel(highWater))).resolves.toBeUndefined();
  });
  it("waits for the low mark when the buffer is full, then cleans up", async () => {
    const channel = fakeChannel(highWater + 1);
    let resolved = false;
    const waiting = waitForRoom(channel).then(() => { resolved = true; });
    await Promise.resolve();
    expect(resolved).toBe(false);
    expect(channel.bufferedAmountLowThreshold).toBe(lowWater);
    channel.drain(lowWater * 2);
    await Promise.resolve();
    expect(resolved).toBe(false);
    channel.drain(lowWater);
    await waiting;
    expect(resolved).toBe(true);
    expect(channel.count()).toBe(0);
  });
  it("stops waiting when the channel closes or the transfer is cancelled", async () => {
    const closing = fakeChannel(highWater * 2);
    const closed = waitForRoom(closing);
    closing.close();
    await expect(closed).rejects.toThrow(/closed/);
    expect(closing.count()).toBe(0);

    const controller = new AbortController();
    const cancelled = fakeChannel(highWater * 2);
    const waiting = waitForRoom(cancelled, controller.signal);
    controller.abort(new Error("cancelled"));
    await expect(waiting).rejects.toThrow("cancelled");
    expect(cancelled.count()).toBe(0);
    await expect(waitForRoom(fakeChannel(0), controller.signal)).rejects.toThrow("cancelled");
  });
  it("refuses to send on a closed channel", async () => {
    const channel = fakeChannel(0);
    channel.readyState = "closing";
    await expect(waitForRoom(channel)).rejects.toThrow(/closed/);
  });
});

describe("progress", () => {
  it("works out speed and time left", () => {
    const stats = transferStats(10 * 1024 * 1024, 30 * 1024 * 1024, 2000);
    expect(stats.megabytesPerSecond).toBe(5);
    expect(stats.secondsLeft).toBe(4);
    expect(transferStats(0, 10, 0)).toEqual({ megabytesPerSecond: 0, secondsLeft: Infinity });
  });
  it("says time left in plain words", () => {
    expect(timeLeft(Infinity)).toBe("");
    expect(timeLeft(0.2)).toBe("almost done");
    expect(timeLeft(4.2)).toBe("about 5 s left");
    expect(timeLeft(600)).toBe("about 10 min left");
    expect(timeLeft(4 * 3600)).toBe("about 4 h left");
  });
  it("says how the devices are connected", () => {
    expect(describeRoute("host", "host")).toMatch(/local network/);
    expect(describeRoute("srflx", "host")).toMatch(/directly over the internet/);
    expect(describeRoute("prflx", "srflx")).toMatch(/directly over the internet/);
    expect(describeRoute(undefined, "host")).toBe("");
  });
  it("explains failures plainly, without claiming there is no server", () => {
    expect(messages.noDirect).toBe("Couldn't connect directly. Both devices need to be on networks that allow direct connections — try the same Wi-Fi.");
    expect(messages.wrongCode("123456")).toContain("123456");
    expect(Object.values(messages).join(" ")).not.toMatch(/\b(serverless|ICE|STUN|WebRTC|peer)\b/i);
  });
});
