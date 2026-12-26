// Alloo's pairing server. It introduces two devices so they can connect to each other directly:
// it passes small connection messages (offer, answer, network addresses) between them and never
// receives any file data. One Durable Object per room holds the two WebSockets (with hibernation,
// so an idle room costs nothing); one per six-digit code points at its room for ten minutes.

import {
  admit, checkMessage, claimable, closesAt, fullBucket, idleLimitMs, isCode, isRoomId, lookupRate,
  makeCode, makeRoomId, messageRate, originAllowed, parseOrigins, takeToken,
  type Bucket, type CodeClaim, type Role,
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
interface Env { ROOMS: Namespace; CODES: Namespace; ALLOWED_ORIGINS?: string }

const SocketPair = (globalThis as unknown as { WebSocketPair: new () => { 0: Socket; 1: Socket } }).WebSocketPair;
const upgraded = (client: Socket) => new Response(null, { status: 101, webSocket: client } as ResponseInit);

interface Peer { role: Role; last: number; bucket: Bucket }

// Best effort only: counts are kept per server instance, which is enough to slow down guessing.
const byAddress = new Map<string, Bucket>();
function slowDown(request: Request) {
  const address = request.headers.get("cf-connecting-ip") ?? "local";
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    const origin = request.headers.get("origin");
    if (!originAllowed(origin, parseOrigins(env.ALLOWED_ORIGINS))) return new Response("Forbidden", { status: 403 });
    const allowedOrigin = origin!;
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: {
        "access-control-allow-origin": allowedOrigin, "access-control-allow-methods": "GET, POST", "access-control-max-age": "600", vary: "Origin",
      } });
    }

    // POST /rooms: a new room with a free six-digit code.
    if (url.pathname === "/rooms" && request.method === "POST") {
      if (slowDown(request)) return reply({ error: "slow-down" }, 429, allowedOrigin);
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = makeCode();
        const room = makeRoomId();
        const claim = await env.CODES.get(env.CODES.idFromName(code)).fetch("https://code/claim", {
          method: "POST", body: JSON.stringify({ room }),
        });
        if (claim.ok) return reply({ code, room, expires: Date.now() + idleLimitMs }, 201, allowedOrigin);
      }
      return reply({ error: "busy" }, 503, allowedOrigin);
    }

    // GET /codes/123456: the room a code belongs to.
    const code = /^\/codes\/([^/]+)$/.exec(url.pathname)?.[1];
    if (code !== undefined && request.method === "GET") {
      if (slowDown(request)) return reply({ error: "slow-down" }, 429, allowedOrigin);
      if (!isCode(code)) return reply({ error: "not-found" }, 404, allowedOrigin);
      const found = await env.CODES.get(env.CODES.idFromName(code)).fetch("https://code/resolve");
      return found.ok ? reply(await found.json(), 200, allowedOrigin) : reply({ error: "not-found" }, 404, allowedOrigin);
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

/** One room: at most a sender and a receiver, closed after ten minutes without messages. */
export class Room {
  constructor(private ctx: State) {}

  async fetch(request: Request) {
    const role = new URL(request.url).searchParams.get("role") as Role;
    const peers = this.ctx.getWebSockets();
    const { 0: client, 1: server } = new SocketPair();
    const verdict = admit(peers.map((socket) => this.peer(socket).role), role);
    if (!verdict.ok) {
      // Tell the page why before closing, since a refused upgrade gives it no reason.
      server.accept();
      server.send(JSON.stringify({ type: "error", reason: verdict.reason }));
      server.close(4000 + verdict.status, verdict.reason);
      return upgraded(client);
    }
    const now = Date.now();
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ role, last: now, bucket: fullBucket(messageRate, now) } satisfies Peer);
    server.send(JSON.stringify({ type: "joined", role, peers: peers.length + 1 }));
    for (const other of peers) other.send(JSON.stringify({ type: "peer-joined" }));
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(now + idleLimitMs);
    return upgraded(client);
  }

  private peer(socket: Socket) {
    return socket.deserializeAttachment() as Peer;
  }

  async webSocketMessage(socket: Socket, message: string | ArrayBuffer) {
    const peer = this.peer(socket);
    const now = Date.now();
    const { allowed, bucket } = takeToken(peer.bucket, now);
    socket.serializeAttachment({ ...peer, last: now, bucket } satisfies Peer);
    if (!allowed) {
      socket.send(JSON.stringify({ type: "error", reason: "slow-down" }));
      return;
    }
    const checked = checkMessage(message);
    if (!checked.ok) {
      if (checked.reason === "binary" || checked.reason === "too-big") socket.close(1009, checked.reason);
      else socket.send(JSON.stringify({ type: "error", reason: checked.reason }));
      return;
    }
    for (const other of this.ctx.getWebSockets()) if (other !== socket) other.send(message as string);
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
    for (const other of rest) other.send(JSON.stringify({ type: "peer-left" }));
    if (!rest.length) {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
    }
  }

  async alarm() {
    const peers = this.ctx.getWebSockets();
    if (!peers.length) return this.ctx.storage.deleteAll();
    const at = closesAt(peers.map((socket) => this.peer(socket).last), 0);
    if (Date.now() < at) return this.ctx.storage.setAlarm(at);
    for (const socket of peers) {
      socket.send(JSON.stringify({ type: "error", reason: "expired" }));
      socket.close(4408, "expired");
    }
    await this.ctx.storage.deleteAll();
  }
}

/** One six-digit code: which room it opens, until it expires. */
export class Code {
  constructor(private ctx: State) {}

  async fetch(request: Request) {
    const now = Date.now();
    const claim = await this.ctx.storage.get<CodeClaim>("claim");
    if (new URL(request.url).pathname === "/claim") {
      if (!claimable(claim, now)) return new Response("taken", { status: 409 });
      const { room } = await request.json() as { room: string };
      if (!isRoomId(room)) return new Response("bad room", { status: 400 });
      const expires = now + idleLimitMs;
      await this.ctx.storage.put("claim", { room, expires } satisfies CodeClaim);
      await this.ctx.storage.setAlarm(expires);
      return new Response("ok");
    }
    if (!claim || claim.expires <= now) return new Response("not found", { status: 404 });
    return Response.json({ room: claim.room });
  }

  async alarm() {
    const claim = await this.ctx.storage.get<CodeClaim>("claim");
    if (claim && claim.expires > Date.now()) return this.ctx.storage.setAlarm(claim.expires);
    await this.ctx.storage.deleteAll();
  }
}
