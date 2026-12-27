import { describe, it, expect } from "vitest";
import {
  addressKey, cleanMessage, isLocalAddress, codeResolvable, joinRoom, maxRefusedJoins, maxRoomMs, idleLimitMs, roomEndsAt,
  strikeLimit, wrongCodeAllowed, wrongCodeRate, type RoomState,
} from "../../services/signaling/src/rooms";

const sdp = (type: "offer" | "answer") => `v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=fingerprint:sha-256 AB:CD\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n`;
const offer = { type: "offer", description: { type: "offer", sdp: sdp("offer") } };
const answer = { type: "answer", description: { type: "answer", sdp: sdp("answer") } };
const ice = { type: "ice", candidate: { candidate: "candidate:1 1 udp 2122260223 abc.local 54321 typ host", sdpMid: "0", sdpMLineIndex: 0, usernameFragment: "aB3d" } };

describe("connection messages are checked strictly and rebuilt before they are passed on", () => {
  it("passes on a well-formed offer, answer and network address", () => {
    expect(JSON.parse((cleanMessage(JSON.stringify(offer), "send") as { text: string }).text)).toEqual(offer);
    expect(JSON.parse((cleanMessage(JSON.stringify(answer), "receive") as { text: string }).text)).toEqual(answer);
    expect(JSON.parse((cleanMessage(JSON.stringify(ice), "receive") as { text: string }).text)).toEqual(ice);
    expect(JSON.parse((cleanMessage(JSON.stringify({ type: "bye" }), "send") as { text: string }).text)).toEqual({ type: "bye" });
    const end = { type: "ice", candidate: { candidate: "", sdpMid: null, sdpMLineIndex: null } };
    expect(cleanMessage(JSON.stringify(end), "send")).toMatchObject({ ok: true });
  });
  it("drops every field it does not know, so nothing else is reflected to the other device", () => {
    const extra = { ...offer, note: "<img src=x>", description: { ...offer.description, extra: 1 } };
    const out = cleanMessage(JSON.stringify(extra), "send");
    expect(out.ok).toBe(true);
    expect((out as { text: string }).text).not.toMatch(/note|extra|img/);
  });
  it("only lets the sending side offer and only the receiving side answer", () => {
    expect(cleanMessage(JSON.stringify(offer), "receive")).toEqual({ ok: false, reason: "wrong-side" });
    expect(cleanMessage(JSON.stringify(answer), "send")).toEqual({ ok: false, reason: "wrong-side" });
  });
  it("refuses malformed or oversized parts", () => {
    const bad = [
      { type: "offer" },
      { type: "offer", description: "v=0" },
      { type: "offer", description: { type: "answer", sdp: sdp("offer") } },
      { type: "offer", description: { type: "offer", sdp: "hello" } },
      { type: "offer", description: { type: "offer", sdp: 5 } },
      { type: "ice" },
      { type: "ice", candidate: { candidate: "not a candidate", sdpMid: "0", sdpMLineIndex: 0 } },
      { type: "ice", candidate: { candidate: "candidate:" + "x".repeat(2000), sdpMid: "0", sdpMLineIndex: 0 } },
      { type: "ice", candidate: { candidate: "candidate:1\n1", sdpMid: "0", sdpMLineIndex: 0 } },
      { type: "ice", candidate: { candidate: "candidate:1", sdpMid: "x".repeat(100), sdpMLineIndex: 0 } },
      { type: "ice", candidate: { candidate: "candidate:1", sdpMid: "0", sdpMLineIndex: -1 } },
      { type: "ice", candidate: { candidate: "candidate:1", sdpMid: "0", sdpMLineIndex: 1.5 } },
      { type: "error", reason: "full" },
      { type: "peer-joined" },
    ];
    for (const message of bad) expect(cleanMessage(JSON.stringify(message), "send").ok, JSON.stringify(message)).toBe(false);
    expect(cleanMessage(new ArrayBuffer(4), "send")).toEqual({ ok: false, reason: "binary" });
  });
});

describe("rooms are registered, single-use and locked after many refused joins", () => {
  const fresh = (): RoomState => ({ code: "123456", created: 0, sender: false, paired: false, refused: 0, locked: false });
  it("refuses any device for a room the server never made", () => {
    expect(joinRoom(undefined, [], "send").verdict).toMatchObject({ ok: false, reason: "not-found" });
    expect(joinRoom(undefined, [], "receive").verdict).toMatchObject({ ok: false, reason: "not-found" });
  });
  it("lets one sender, then one receiver in, and marks the room paired", () => {
    let step = joinRoom(fresh(), [], "send");
    expect(step.verdict).toEqual({ ok: true });
    expect(step.state.sender).toBe(true);
    step = joinRoom(step.state, ["send"], "receive");
    expect(step.verdict).toEqual({ ok: true });
    expect(step.state.paired).toBe(true);
  });
  it("never lets a second receiver in after pairing, even after the first one left", () => {
    let state = joinRoom(joinRoom(fresh(), [], "send").state, ["send"], "receive").state;
    const again = joinRoom(state, ["send"], "receive");
    expect(again.verdict).toMatchObject({ ok: false, reason: "used" });
    state = again.state;
    expect(state.refused).toBe(1);
  });
  it("never lets a second sender in, even after the first one left", () => {
    const state = joinRoom(fresh(), [], "send").state;
    expect(joinRoom(state, [], "send").verdict).toMatchObject({ ok: false, reason: "used" });
  });
  it(`locks the room after ${maxRefusedJoins} refused joins`, () => {
    let state = joinRoom(joinRoom(fresh(), [], "send").state, ["send"], "receive").state;
    for (let i = 0; i < maxRefusedJoins; i++) state = joinRoom(state, ["send", "receive"], "receive").state;
    expect(state.locked).toBe(true);
    expect(joinRoom(state, [], "receive").verdict).toMatchObject({ ok: false, reason: "locked" });
    expect(joinRoom({ ...fresh(), locked: true }, [], "send").verdict).toMatchObject({ ok: false, reason: "locked" });
  });
  it("ends a room 30 minutes after it was made, however busy", () => {
    expect(maxRoomMs).toBe(30 * 60 * 1000);
    expect(roomEndsAt([1000], 0)).toBe(1000 + idleLimitMs);
    expect(roomEndsAt([maxRoomMs], 0)).toBe(maxRoomMs);
  });
  it("a code stops working once its room is paired", () => {
    expect(codeResolvable({ room: "a".repeat(32), expires: 100 }, 50)).toBe(true);
    expect(codeResolvable({ room: "a".repeat(32), expires: 100, used: true }, 50)).toBe(false);
    expect(codeResolvable({ room: "a".repeat(32), expires: 100 }, 100)).toBe(false);
    expect(codeResolvable(undefined, 0)).toBe(false);
  });
});

describe("guessing codes", () => {
  it("allows 5 wrong codes per address per minute", () => {
    expect(wrongCodeRate).toEqual({ tries: 5, windowMs: 60_000 });
    const tries = [0, 1000, 2000, 3000];
    expect(wrongCodeAllowed(tries, 5000)).toBe(true);
    expect(wrongCodeAllowed([...tries, 4000], 5000)).toBe(false);
    expect(wrongCodeAllowed([...tries, 4000], 60_001)).toBe(true);
  });
  it("counts a whole IPv6 /64 as one address, so changing the last part does not help", () => {
    expect(addressKey("2001:db8:1:2:aaaa::1")).toBe(addressKey("2001:db8:1:2:bbbb:cccc:dddd:eeee"));
    expect(addressKey("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(addressKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(addressKey("2001:db8:1:3::1")).not.toBe(addressKey("2001:db8:1:2::1"));
    expect(addressKey("203.0.113.9")).toBe("203.0.113.9");
    expect(addressKey(null)).toBe("local");
    expect(addressKey("nonsense")).toBe("other");
  });
  it("treats only this computer as local", () => {
    for (const local of [null, "", "127.0.0.1", "127.1.2.3", "::1"]) expect(isLocalAddress(local), String(local)).toBe(true);
    for (const other of ["203.0.113.9", "10.0.0.1", "::2", "2001:db8::1", "127.0.0.1.evil"]) expect(isLocalAddress(other), other).toBe(false);
  });
  it("closes a connection that keeps sending bad messages", () => {
    expect(strikeLimit).toBe(5);
  });
});
