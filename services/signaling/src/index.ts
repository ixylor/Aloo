// Alloo's pairing server. It introduces two devices so they can connect to each other directly:
// it passes small connection messages (offer, answer, network addresses) between them and never
// receives any file data. One Durable Object per room holds the two WebSockets (with hibernation,
// so an idle room costs nothing); one per six-digit code points at its room for ten minutes; one
// per address counts wrong codes, so guessing codes is slow from anywhere.

import {
  addressKey, claimable, isLocalAddress, cleanMessage, codeResolvable, fullBucket, idleLimitMs, isCode, isRoomId, joinRoom, lookupRate,
  makeCode, makeRoomId, messageRate, originAllowed, parseOrigins, roomEndsAt, strikeLimit, takeToken, wrongCodeAllowed,
  wrongCodeRate, type Bucket, type CodeClaim, type Role, type RoomState,
} from "./rooms";

// The few Workers runtime types used here, so the project needs no extra type package.
interface Socket {
  send(message: string): void;
  close(code?: number, reason?: string): void;
  accept(): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}
interface Storage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  deleteAll(): Promise<void>;
  getAlarm(): Promise<number | null>;
  setAlarm(time: number): Promise<void>;
  deleteAlarm(): Promise<void>;
}
interface State {
  storage: Storage;
  acceptWebSocket(socket: Socket, tags?: string[]): void;
  getWebSockets(tag?: string): Socket[];
}
interface Namespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request | string, init?: RequestInit): Promise<Response> };
}
interface Env { ROOMS: Namespace; CODES: Namespace; GUARDS: Namespace; ALLOWED_ORIGINS?: string; ALLOW_LOCAL?: string }

/** Local development only: set with `wrangler dev --var ALLOW_LOCAL:1`. Never set in production. */
const devMode = (env: Env) => env.ALLOW_LOCAL === "1";

const SocketPair = (globalThis as unknown as { WebSocketPair: new () => { 0: Socket; 1: Socket } }).WebSocketPair;
const upgraded = (client: Socket) => new Response(null, { status: 101, webSocket: client } as ResponseInit);

interface Peer { role: Role; last: number; bucket: Bucket; strikes: number }

// A cheap first check, kept per server instance. Wrong codes are also counted per address in a
// Guard object, which holds for every instance.
const byAddress = new Map<string, Bucket>();
function slowDown(request: Request, env: Env) {
  const raw = request.headers.get("cf-connecting-ip");
  // Only the local development server sees requests from this computer, and its browser tests
  // make many rooms from one place. Wrong codes are still counted there.
  if (devMode(env) && isLocalAddress(raw)) return false;
  const address = addressKey(raw);
  const now = Date.now();
  if (byAddress.size > 10_000) byAddress.clear();
  const { allowed, bucket } = takeToken(byAddress.get(address) ?? fullBucket(lookupRate, now), now, lookupRate);
  byAddress.set(address, bucket);
  return !allowed;
}

function reply(body: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json", "cache-control": "no-store",
      "access-control-allow-origin": origin, vary: "Origin",
    },
  });
}

const send = (socket: Socket, message: object) => {
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // The socket is closing.
  }
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    const origin = request.headers.get("origin");
    if (!originAllowed(origin, parseOrigins(env.ALLOWED_ORIGINS), devMode(env))) return new Response("Forbidden", { status: 403 });
    const allowedOrigin = origin!;
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: {
        "access-control-allow-origin": allowedOrigin, "access-control-allow-methods": "GET, POST", "access-control-max-age": "600", vary: "Origin",
      } });
    }

    // POST /rooms: a new room with a free six-digit code.
    if (url.pathname === "/rooms" && request.method === "POST") {
      if (slowDown(request, env)) return reply({ error: "slow-down" }, 429, allowedOrigin);
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = makeCode();
        const room = makeRoomId();
        const claim = await env.CODES.get(env.CODES.idFromName(code)).fetch("https://code/claim", {
          method: "POST", body: JSON.stringify({ room }),
        });
        if (!claim.ok) continue;
        // Only rooms made here can be joined.
        const opened = await env.ROOMS.get(env.ROOMS.idFromName(room)).fetch("https://room/open", {
          method: "POST", body: JSON.stringify({ code }),
        });
        if (opened.ok) return reply({ code, room, expires: Date.now() + idleLimitMs }, 201, allowedOrigin);
      }
      return reply({ error: "busy" }, 503, allowedOrigin);
    }

    // GET /codes/123456: the room a code belongs to.
    const code = /^\/codes\/([^/]+)$/.exec(url.pathname)?.[1];
    if (code !== undefined && request.method === "GET") {
      if (slowDown(request, env)) return reply({ error: "slow-down" }, 429, allowedOrigin);
      // Local development: browser tests for several device types share one address, so keep their
      // wrong-code counts apart by browser. Production always counts by address alone.
      const guardKey = addressKey(request.headers.get("cf-connecting-ip")) + (devMode(env) ? "|" + (request.headers.get("user-agent") ?? "") : "");
      const guard = env.GUARDS.get(env.GUARDS.idFromName(guardKey));
      if ((await guard.fetch("https://guard/check")).status === 429) return reply({ error: "slow-down" }, 429, allowedOrigin);
      const found = isCode(code) ? await env.CODES.get(env.CODES.idFromName(code)).fetch("https://code/resolve") : undefined;
      if (found?.ok) return reply(await found.json(), 200, allowedOrigin);
      await guard.fetch("https://guard/wrong", { method: "POST" });
      return reply({ error: "not-found" }, 404, allowedOrigin);
    }

    // GET /rooms/<id>/ws?role=send|receive: the WebSocket for one device.
    const room = /^\/rooms\/([^/]+)\/ws$/.exec(url.pathname)?.[1];
    if (room !== undefined) {
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
      const role = url.searchParams.get("role");
      if (!isRoomId(room) || (role !== "send" && role !== "receive")) return new Response("Not found", { status: 404 });
      return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
    }
    return new Response("Not found", { status: 404 });
  },
};

/** One room: one sender and then one receiver, once. It is closed ten minutes after the last
 * message, thirty minutes after it was made at the latest, and forgotten when both have left. */
export class Room {
  constructor(private ctx: State, private env: Env) {}

  async fetch(request: Request) {
    const url = new URL(request.url);
    if (url.pathname === "/open") {
      if (await this.ctx.storage.get<RoomState>("room")) return new Response("exists", { status: 409 });
      const { code } = await request.json() as { code: string };
      if (!isCode(code)) return new Response("bad code", { status: 400 });
      const now = Date.now();
      await this.ctx.storage.put("room", { code, created: now, sender: false, paired: false, refused: 0, locked: false } satisfies RoomState);
      await this.ctx.storage.setAlarm(now + idleLimitMs);
      return new Response("ok");
    }
    const role = url.searchParams.get("role") as Role;
    const peers = this.ctx.getWebSockets();
    const { 0: client, 1: server } = new SocketPair();
    const { verdict, state } = joinRoom(await this.ctx.storage.get<RoomState>("room"), peers.map((socket) => this.peer(socket).role), role);
    if (state) await this.ctx.storage.put("room", state);
    if (!verdict.ok) {
      // Tell the page why before closing, since a refused upgrade gives it no reason.
      server.accept();
      server.send(JSON.stringify({ type: "error", reason: verdict.reason }));
      server.close(4000 + verdict.status, verdict.reason);
      return upgraded(client);
    }
    const now = Date.now();
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ role, last: now, bucket: fullBucket(messageRate, now), strikes: 0 } satisfies Peer);
    server.send(JSON.stringify({ type: "joined", role, peers: peers.length + 1 }));
    for (const other of peers) send(other, { type: "peer-joined" });
    // Once paired, the code stops working, so nobody else can look the room up.
    if (role === "receive" && state) {
      await this.env.CODES.get(this.env.CODES.idFromName(state.code)).fetch("https://code/use", {
        method: "POST", body: JSON.stringify({ room: url.pathname.split("/")[2] }),
      }).catch(() => undefined);
    }
    return upgraded(client);
  }

  private peer(socket: Socket) {
    return socket.deserializeAttachment() as Peer;
  }

  async webSocketMessage(socket: Socket, message: string | ArrayBuffer) {
    const peer = this.peer(socket);
    const now = Date.now();
    const { allowed, bucket } = takeToken(peer.bucket, now);
    const cleaned = allowed ? cleanMessage(message, peer.role) : { ok: false as const, reason: "slow-down" };
    const strikes = peer.strikes + (cleaned.ok ? 0 : 1);
    socket.serializeAttachment({ ...peer, last: now, bucket, strikes } satisfies Peer);
    if (!cleaned.ok) {
      // File data and oversized messages close the connection at once; other mistakes after a few.
      if (cleaned.reason === "binary" || cleaned.reason === "too-big") socket.close(1009, cleaned.reason);
      else if (strikes >= strikeLimit) socket.close(1008, "too-many-bad-messages");
      else send(socket, { type: "error", reason: cleaned.reason });
      return;
    }
    // Only the rebuilt message is passed on, never the text the device sent.
    for (const other of this.ctx.getWebSockets()) {
      if (other === socket) continue;
      try {
        other.send(cleaned.text);
      } catch {
        // The other device is leaving.
      }
    }
  }

  async webSocketClose(socket: Socket, code: number) {
    try {
      socket.close(code === 1005 || code === 1006 ? 1000 : code, "closed");
    } catch {
      // Already closed.
    }
    await this.peerLeft(socket);
  }

  async webSocketError(socket: Socket) {
    await this.peerLeft(socket);
  }

  private async peerLeft(socket: Socket) {
    const rest = this.ctx.getWebSockets().filter((other) => other !== socket);
    for (const other of rest) send(other, { type: "peer-left" });
    // When everyone has gone the room is forgotten, and a room the server does not know can
    // never be joined again.
    if (!rest.length) {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
    }
  }

  async alarm() {
    const peers = this.ctx.getWebSockets();
    const state = await this.ctx.storage.get<RoomState>("room");
    if (!peers.length || !state) {
      for (const socket of peers) socket.close(4408, "expired");
      return this.ctx.storage.deleteAll();
    }
    const at = roomEndsAt(peers.map((socket) => this.peer(socket).last), state.created);
    if (Date.now() < at) return this.ctx.storage.setAlarm(at);
    for (const socket of peers) {
      send(socket, { type: "error", reason: "expired" });
      socket.close(4408, "expired");
    }
    await this.ctx.storage.deleteAll();
  }
}

/** One six-digit code: which room it opens, until it expires or its room is paired. */
export class Code {
  constructor(private ctx: State) {}

  async fetch(request: Request) {
    const now = Date.now();
    const claim = await this.ctx.storage.get<CodeClaim>("claim");
    const path = new URL(request.url).pathname;
    if (path === "/claim") {
      if (!claimable(claim, now)) return new Response("taken", { status: 409 });
      const { room } = await request.json() as { room: string };
      if (!isRoomId(room)) return new Response("bad room", { status: 400 });
      const expires = now + idleLimitMs;
      await this.ctx.storage.put("claim", { room, expires } satisfies CodeClaim);
      await this.ctx.storage.setAlarm(expires);
      return new Response("ok");
    }
    if (path === "/use") {
      const { room } = await request.json() as { room: string };
      if (claim && claim.room === room) await this.ctx.storage.put("claim", { ...claim, used: true } satisfies CodeClaim);
      return new Response("ok");
    }
    if (!codeResolvable(claim, now)) return new Response("not found", { status: 404 });
    return Response.json({ room: claim!.room });
  }

  async alarm() {
    const claim = await this.ctx.storage.get<CodeClaim>("claim");
    if (claim && claim.expires > Date.now()) return this.ctx.storage.setAlarm(claim.expires);
    await this.ctx.storage.deleteAll();
  }
}

/** One address (or IPv6 /64): when it last typed wrong codes. */
export class Guard {
  constructor(private ctx: State) {}

  async fetch(request: Request) {
    const now = Date.now();
    const tries = ((await this.ctx.storage.get<number[]>("wrong")) ?? []).filter((at) => now - at < wrongCodeRate.windowMs);
    if (new URL(request.url).pathname === "/wrong") {
      tries.push(now);
      await this.ctx.storage.put("wrong", tries.slice(-wrongCodeRate.tries));
      await this.ctx.storage.setAlarm(now + wrongCodeRate.windowMs);
      return new Response("ok");
    }
    return new Response(null, { status: wrongCodeAllowed(tries, now) ? 204 : 429 });
  }

  async alarm() {
    const tries = (await this.ctx.storage.get<number[]>("wrong")) ?? [];
    const last = Math.max(0, ...tries);
    if (Date.now() - last < wrongCodeRate.windowMs) return this.ctx.storage.setAlarm(last + wrongCodeRate.windowMs);
    await this.ctx.storage.deleteAll();
  }
}
