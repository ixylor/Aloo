import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { takeFile } from "../../lib/saved-data";
import { qrPath } from "../../lib/qr";
import {
  chunks, cleanCode, describeRoute, encodeControl, iceServers, messages, parseControl, readSize,
  roomFromHash, signalUrl, timeLeft, transferStats, uniqueNames, waitForRoom, type Control, type FileInfo,
} from "../../lib/send-files";
import { listenForImages } from "../shared/image-client";
import type { HashFinish, HashUpdate } from "../../workers/send-hash";

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const server = signalUrl(import.meta.env.PUBLIC_SIGNAL_URL, location.hostname);
const socketBase = server.replace(/^http/, "ws");

const sendSide = $<HTMLElement>("#send-side");
const receiveSide = $<HTMLFormElement>("#receive-side");
const pairing = $<HTMLElement>("#pairing");
const pairCode = $<HTMLElement>("#pair-code");
const pairLink = $<HTMLAnchorElement>("#pair-link");
const qr = $<SVGSVGElement>("#pair-qr");
const codeInput = $<HTMLInputElement>("#receive-code");
const status = $<HTMLElement>("#send-status");
const route = $<HTMLElement>("#send-route");
const transfer = $<HTMLElement>("#transfer");
const totalProgress = $<HTMLProgressElement>("#total-progress");
const totalNote = $<HTMLElement>("#total-note");
const cancelButton = $<HTMLButtonElement>("#cancel");
const againButton = $<HTMLButtonElement>("#again");
const fileList = $<HTMLUListElement>("#file-list");
const folderPicker = $<HTMLInputElement>("#folder");

$<HTMLElement>("#pair-site").textContent = `${location.host}/send-files`;

function show(text: string, state?: "error" | "done") {
  status.textContent = text;
  if (state) status.dataset.state = state;
  else delete status.dataset.state;
}

// ---- Checking files: SHA-256 in a worker, piece by piece. ----

let hashWorker: Worker | undefined;
function hasher() {
  if (!hashWorker) {
    hashWorker = new Worker(new URL("../../workers/send-hash.ts", import.meta.url), { type: "module" });
    hashWorker.addEventListener("error", () => { hashWorker = undefined; }, { once: true });
  }
  const worker = hashWorker;
  const id = crypto.randomUUID();
  let chain: Promise<unknown> = Promise.resolve();
  return {
    /** Hands pieces to the worker in order; the pieces are moved, not copied. */
    add(parts: ArrayBuffer[]) {
      chain = chain.then(() => runTask(worker, "update", { id, parts } satisfies HashUpdate, { transfer: parts }));
      return chain;
    },
    async finish() {
      await chain;
      return runTask<string>(worker, "finish", { id } satisfies HashFinish);
    },
    drop() {
      chain.catch(() => {}).finally(() => runTask(worker, "drop", { id } satisfies HashFinish).catch(() => {}));
    },
  };
}

// ---- One pairing and transfer. ----

interface Row { item: HTMLLIElement; note: HTMLElement; progress: HTMLProgressElement; size: number; url?: string }

interface Session {
  socket?: WebSocket;
  peer?: RTCPeerConnection;
  channel?: RTCDataChannel;
  abort: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  rows: Row[];
  finished: boolean;
  pendingIce: RTCIceCandidateInit[];
}

let session: Session | undefined;

function newSession() {
  endSession();
  for (const link of fileList.querySelectorAll<HTMLAnchorElement>("a[href^=blob]")) URL.revokeObjectURL(link.href);
  fileList.replaceChildren();
  transfer.hidden = true;
  route.hidden = true;
  pairing.hidden = true;
  againButton.hidden = true;
  cancelButton.hidden = false;
  totalProgress.value = 0;
  totalNote.textContent = "";
  session = { abort: new AbortController(), rows: [], finished: false, pendingIce: [] };
  return session;
}

function endSession() {
  if (!session) return;
  const current = session;
  session = undefined;
  current.abort.abort(new DOMException("Stopped", "AbortError"));
  clearTimeout(current.timer);
  current.socket?.close(1000);
  // Give a cancel message time to leave before the connection closes.
  setTimeout(() => {
    current.channel?.close();
    current.peer?.close();
  }, current.channel?.readyState === "open" ? 300 : 0);
}

function fail(text: string) {
  if (!session) return;
  session.finished = true;
  endSession();
  show(text, "error");
  pairing.hidden = true;
  cancelButton.hidden = true;
  againButton.hidden = false;
}

function finish(text: string) {
  if (!session) return;
  session.finished = true;
  clearTimeout(session.timer);
  show(text, "done");
  cancelButton.hidden = true;
  againButton.hidden = false;
  const current = session;
  setTimeout(() => {
    current.channel?.close();
    current.peer?.close();
  }, 1000);
}

function signal(message: object) {
  if (session?.socket?.readyState === WebSocket.OPEN) session.socket.send(JSON.stringify(message));
}

const reasons: Record<string, string> = {
  "not-found": messages.expired, full: messages.full, taken: messages.full,
  expired: messages.expired, "slow-down": messages.slowDown,
};

/** Connects to the pairing server and handles its messages until the devices are connected. */
function openSocket(current: Session, room: string, role: "send" | "receive", onPeer: (message: { type: string; [key: string]: unknown }) => void) {
  const socket = new WebSocket(`${socketBase}/rooms/${room}/ws?role=${role}`);
  current.socket = socket;
  let opened = false;
  socket.addEventListener("open", () => { opened = true; });
  socket.addEventListener("message", (event) => {
    if (session !== current || typeof event.data !== "string") return;
    let message: { type: string; reason?: string };
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.type === "error") {
      if (message.reason === "slow-down" && current.channel) return;
      fail(reasons[message.reason ?? ""] ?? messages.noServer);
    } else onPeer(message);
  });
  socket.addEventListener("close", (event) => {
    if (session !== current || current.channel?.readyState === "open" || current.finished) return;
    if (!opened) fail(messages.noServer);
    else if (event.code === 4408) fail(messages.expired);
    else if (event.code !== 1000 && event.code < 4000) fail(messages.noServer);
  });
}

function makePeer(current: Session, onChannel: (channel: RTCDataChannel) => void) {
  if (!("RTCPeerConnection" in window)) {
    fail(messages.noWebRtc);
    return undefined;
  }
  current.peer?.close();
  const peer = new RTCPeerConnection({ iceServers });
  current.peer = peer;
  current.pendingIce = [];
  peer.addEventListener("icecandidate", (event) => {
    if (event.candidate) signal({ type: "ice", candidate: event.candidate.toJSON() });
  });
  peer.addEventListener("connectionstatechange", () => {
    if (session !== current || current.finished || current.peer !== peer) return;
    if (peer.connectionState === "failed") fail(current.channel?.readyState === "open" ? messages.lost : messages.noDirect);
  });
  clearTimeout(current.timer);
  current.timer = setTimeout(() => {
    if (session === current && current.channel?.readyState !== "open") fail(messages.noDirect);
  }, 30_000);
  show("Connecting to the other device…");
  const ready = (channel: RTCDataChannel) => {
    channel.binaryType = "arraybuffer";
    current.channel = channel;
    channel.addEventListener("open", () => {
      if (session !== current) return;
      clearTimeout(current.timer);
      // The devices are connected; the pairing server is no longer needed.
      current.socket?.close(1000);
      pairing.hidden = true;
      void showRoute(current, peer);
      onChannel(channel);
    }, { once: true });
    channel.addEventListener("close", () => {
      if (session === current && !current.finished) fail(messages.lost);
    });
  };
  return { peer, ready };
}

async function addIce(current: Session, candidate: RTCIceCandidateInit) {
  if (current.peer?.remoteDescription) await current.peer.addIceCandidate(candidate).catch(() => {});
  else current.pendingIce.push(candidate);
}

async function flushIce(current: Session) {
  for (const candidate of current.pendingIce.splice(0)) await current.peer?.addIceCandidate(candidate).catch(() => {});
}

async function showRoute(current: Session, peer: RTCPeerConnection) {
  try {
    const stats = await peer.getStats();
    let pair: { localCandidateId?: string; remoteCandidateId?: string } | undefined;
    stats.forEach((report) => {
      if (report.type === "transport" && report.selectedCandidatePairId) pair = stats.get(report.selectedCandidatePairId);
    });
    if (!pair) stats.forEach((report) => {
      if (report.type === "candidate-pair" && report.state === "succeeded" && report.nominated) pair ??= report;
    });
    const text = describeRoute(stats.get(pair?.localCandidateId ?? "")?.candidateType, stats.get(pair?.remoteCandidateId ?? "")?.candidateType);
    if (text && session === current) {
      route.textContent = text;
      route.hidden = false;
    }
  } catch {
    // Not knowing the route is fine.
  }
}

// ---- Progress. ----

function makeRows(current: Session, files: FileInfo[], names: string[]) {
  current.rows = files.map((file, index) => {
    const item = document.createElement("li");
    const name = document.createElement("strong");
    name.textContent = names[index];
    const note = document.createElement("small");
    note.textContent = ` · ${formatBytes(file.size)} · waiting`;
    const progress = document.createElement("progress");
    progress.max = 1;
    progress.value = 0;
    progress.setAttribute("aria-label", names[index]);
    item.append(name, note, progress);
    return { item, note, progress, size: file.size };
  });
  fileList.replaceChildren(...current.rows.map((row) => row.item));
  transfer.hidden = false;
}

function progressReporter(total: number) {
  const started = performance.now();
  let shown = 0;
  return {
    started,
    update(done: number, force = false) {
      const now = performance.now();
      if (!force && now - shown < 120) return;
      shown = now;
      totalProgress.value = total ? done / total : 1;
      const { megabytesPerSecond, secondsLeft } = transferStats(done, total, now - started);
      totalNote.textContent = `${formatBytes(done)} of ${formatBytes(total)}`
        + (now - started > 300 ? ` · ${megabytesPerSecond.toFixed(1)} MB/s` : "")
        + (done < total && now - started > 300 ? ` · ${timeLeft(secondsLeft)}` : "");
    },
    summary(bytes: number) {
      const seconds = (performance.now() - started) / 1000;
      return `${formatBytes(bytes)} in ${seconds < 0.1 ? "under 0.1" : seconds.toFixed(1)} s`
        + (seconds > 0 ? ` (${transferStats(bytes, bytes, seconds * 1000).megabytesPerSecond.toFixed(1)} MB/s)` : "");
    },
  };
}

function setRow(row: Row, text: string, state?: "done" | "error") {
  row.note.textContent = ` · ${formatBytes(row.size)} · ${text}`;
  if (state) row.item.dataset.state = state;
  if (state) row.progress.remove();
}

// ---- Sending. ----

async function startSending(files: File[]) {
  if (!files.length) return;
  const current = newSession();
  show("Getting a code…");
  let created: { code: string; room: string };
  try {
    const response = await fetch(`${server}/rooms`, { method: "POST", signal: current.abort.signal });
    if (response.status === 429) return fail(messages.slowDown);
    if (!response.ok) throw new Error(String(response.status));
    created = await response.json();
  } catch {
    if (session === current) fail(messages.noServer);
    return;
  }
  if (session !== current) return;
  pairCode.textContent = `${created.code.slice(0, 3)} ${created.code.slice(3)}`;
  const link = `${location.origin}/send-files#room=${created.room}`;
  pairLink.href = link;
  pairing.hidden = false;
  show(`Waiting for the other device… ${files.length === 1 ? "1 file" : `${files.length} files`}, ${formatBytes(files.reduce((sum, file) => sum + file.size, 0))}.`);
  void drawQr(link, current);

  openSocket(current, created.room, "send", async (message) => {
    if (message.type === "peer-joined") {
      const made = makePeer(current, (channel) => void sendAll(current, channel, files));
      if (!made) return;
      made.ready(made.peer.createDataChannel("files", { ordered: true }));
      const offer = await made.peer.createOffer();
      await made.peer.setLocalDescription(offer);
      signal({ type: "offer", description: made.peer.localDescription });
    } else if (message.type === "answer" && current.peer) {
      await current.peer.setRemoteDescription(message.description as RTCSessionDescriptionInit).catch(() => fail(messages.noDirect));
      await flushIce(current);
    } else if (message.type === "ice") {
      await addIce(current, message.candidate as RTCIceCandidateInit);
    } else if (message.type === "peer-left" && current.channel?.readyState !== "open") {
      clearTimeout(current.timer);
      current.peer?.close();
      current.peer = undefined;
      current.channel = undefined;
      show("The other device left. Waiting for a device…");
    }
  });
}

async function drawQr(link: string, current: Session) {
  try {
    const { loadQrEngine } = await import("../qr-code-generator/engine");
    const code = (await loadQrEngine()).encode(link, "medium");
    if (!code || session !== current) return;
    qr.setAttribute("viewBox", `0 0 ${code.size + 8} ${code.size + 8}`);
    qr.querySelector("path")!.setAttribute("d", qrPath(code.size, code.modules, 4));
    qr.removeAttribute("hidden");
  } catch {
    // The code and the link still work without the picture.
  }
}

async function sendAll(current: Session, channel: RTCDataChannel, files: File[]) {
  const { signal: stop } = current.abort;
  const list = files.map((file) => ({ name: file.webkitRelativePath || file.name, size: file.size }));
  const total = list.reduce((sum, file) => sum + file.size, 0);
  const checked = new Map<number, boolean>();
  makeRows(current, list, list.map(({ name }) => name));
  show(`Sending ${files.length === 1 ? "1 file" : `${files.length} files`}…`);
  const progress = progressReporter(total);
  let allChecked: () => void;
  const everyFileChecked = new Promise<void>((resolve) => { allChecked = resolve; });

  channel.addEventListener("message", (event) => {
    if (typeof event.data !== "string" || session !== current) return;
    const message = parseControl(event.data);
    if (message?.t === "cancel") return fail(messages.cancelledThere);
    if (message?.t !== "checked" || !current.rows[message.i] || checked.has(message.i)) return;
    checked.set(message.i, message.ok);
    setRow(current.rows[message.i], message.ok ? "Verified" : "Didn't arrive intact", message.ok ? "done" : "error");
    if (checked.size === files.length) allChecked();
  });

  let done = 0;
  try {
    channel.send(encodeControl({ t: "list", files: list }));
    for (const [index, file] of files.entries()) {
      const row = current.rows[index];
      const hash = hasher();
      try {
        channel.send(encodeControl({ t: "file", i: index, name: list[index].name, size: file.size }));
        setRow(row, "sending");
        let next = file.slice(0, readSize).arrayBuffer();
        for (let offset = 0; offset < file.size; offset += readSize) {
          const buffer = await next;
          stop.throwIfAborted();
          if (offset + readSize < file.size) next = file.slice(offset + readSize, offset + 2 * readSize).arrayBuffer();
          for (const piece of chunks(new Uint8Array(buffer))) {
            await waitForRoom(channel, stop);
            channel.send(piece);
          }
          done += buffer.byteLength;
          row.progress.value = file.size ? (offset + buffer.byteLength) / file.size : 1;
          progress.update(done);
          await hash.add([buffer]);
        }
        const sha256 = await hash.finish();
        await waitForRoom(channel, stop);
        channel.send(encodeControl({ t: "end", i: index, sha256 }));
        if (!checked.has(index)) setRow(row, "sent, being checked");
      } catch (error) {
        hash.drop();
        throw error;
      }
    }
    channel.send(encodeControl({ t: "done" }));
    progress.update(total, true);
    show("Sent. Waiting for the other device to check the files…");
    await everyFileChecked;
    if (session !== current) return;
    const bad = [...checked.values()].filter((ok) => !ok).length;
    if (bad) fail(`${bad === 1 ? "1 file" : `${bad} files`} didn't arrive intact. Try sending again.`);
    else finish(`All ${files.length === 1 ? "1 file" : `${files.length} files`} sent and verified · ${progress.summary(total)}`);
  } catch (error) {
    if (session !== current || current.finished) return;
    fail(error instanceof Error && error.message === "The connection closed." ? messages.lost : "Couldn't read a file to send it. Choose the files again.");
  }
}

// ---- Receiving. ----

async function receiveByCode(code: string) {
  const current = newSession();
  show("Looking for the other device…");
  let room: string;
  try {
    const response = await fetch(`${server}/codes/${code}`, { signal: current.abort.signal });
    if (response.status === 404) return fail(messages.wrongCode(code));
    if (response.status === 429) return fail(messages.slowDown);
    if (!response.ok) throw new Error(String(response.status));
    ({ room } = await response.json());
  } catch {
    if (session === current) fail(messages.noServer);
    return;
  }
  if (session === current) join(current, room);
}

function join(current: Session, room: string) {
  show("Looking for the other device…");
  openSocket(current, room, "receive", async (message) => {
    if (message.type === "joined") show("Connecting to the other device…");
    else if (message.type === "offer") {
      const made = makePeer(current, (channel) => receiveAll(current, channel));
      if (!made) return;
      made.peer.addEventListener("datachannel", (event) => made.ready(event.channel), { once: true });
      try {
        await made.peer.setRemoteDescription(message.description as RTCSessionDescriptionInit);
        await flushIce(current);
        await made.peer.setLocalDescription(await made.peer.createAnswer());
        signal({ type: "answer", description: made.peer.localDescription });
      } catch {
        fail(messages.noDirect);
      }
    } else if (message.type === "ice") {
      await addIce(current, message.candidate as RTCIceCandidateInit);
    } else if (message.type === "peer-left" && current.channel?.readyState !== "open") {
      fail(messages.expired);
    }
  });
}

interface Incoming {
  index: number;
  size: number;
  received: number;
  parts: Blob[];
  pending: ArrayBuffer[];
  pendingBytes: number;
  hash: ReturnType<typeof hasher>;
}

function receiveAll(current: Session, channel: RTCDataChannel) {
  let list: FileInfo[] | undefined;
  let names: string[] = [];
  let incoming: Incoming | undefined;
  let nextIndex = 0;
  let total = 0;
  let done = 0;
  let progress: ReturnType<typeof progressReporter> | undefined;
  const checks: Promise<boolean>[] = [];
  show("Connected. Waiting for the files…");

  const broken = () => {
    try {
      channel.send(encodeControl({ t: "cancel" }));
    } catch {
      // Closing anyway.
    }
    incoming?.hash.drop();
    fail("The files didn't arrive in the expected order. Try sending again.");
  };

  function flush(file: Incoming) {
    if (!file.pending.length) return;
    file.parts.push(new Blob(file.pending));
    const parts = file.pending;
    file.pending = [];
    file.pendingBytes = 0;
    file.hash.add(parts).catch(() => {});
  }

  async function check(file: Incoming, expected: string) {
    const row = current.rows[file.index];
    setRow(row, "checking");
    let ok = false;
    try {
      ok = (await file.hash.finish()) === expected;
    } catch {
      ok = false;
    }
    if (session !== current) return ok;
    if (ok) {
      const blob = new Blob(file.parts);
      const url = URL.createObjectURL(blob);
      row.url = url;
      setRow(row, "Verified", "done");
      const save = document.createElement("a");
      save.className = "download";
      save.href = url;
      save.download = names[file.index];
      save.textContent = "Save";
      save.setAttribute("aria-label", `Save ${names[file.index]}`);
      row.item.append(save);
    } else {
      setRow(row, "Didn't arrive intact — ask for it to be sent again", "error");
    }
    if (channel.readyState === "open") channel.send(encodeControl({ t: "checked", i: file.index, ok }));
    return ok;
  }

  channel.addEventListener("message", async (event) => {
    if (session !== current || current.finished) return;
    if (typeof event.data !== "string") {
      const data = event.data as ArrayBuffer;
      if (!incoming || incoming.received + data.byteLength > incoming.size) return broken();
      incoming.pending.push(data);
      incoming.received += data.byteLength;
      incoming.pendingBytes += data.byteLength;
      done += data.byteLength;
      if (incoming.pendingBytes >= readSize) flush(incoming);
      current.rows[incoming.index].progress.value = incoming.received / incoming.size;
      progress?.update(done);
      return;
    }
    const message = parseControl(event.data) as Control | null;
    if (!message) return broken();
    switch (message.t) {
      case "list":
        if (list) return broken();
        list = message.files;
        names = uniqueNames(list.map(({ name }) => name));
        total = list.reduce((sum, file) => sum + file.size, 0);
        makeRows(current, list, names);
        progress = progressReporter(total);
        show(`Receiving ${list.length === 1 ? "1 file" : `${list.length} files`}, ${formatBytes(total)}…`);
        return;
      case "file":
        if (!list || incoming || message.i !== nextIndex || list[message.i]?.size !== message.size) return broken();
        nextIndex++;
        incoming = { index: message.i, size: message.size, received: 0, parts: [], pending: [], pendingBytes: 0, hash: hasher() };
        setRow(current.rows[message.i], "receiving");
        return;
      case "end": {
        if (!incoming || message.i !== incoming.index || incoming.received !== incoming.size) return broken();
        const file = incoming;
        incoming = undefined;
        flush(file);
        checks.push(check(file, message.sha256));
        return;
      }
      case "done": {
        if (!list || incoming || nextIndex !== list.length) return broken();
        progress?.update(total, true);
        const results = await Promise.all(checks);
        if (session !== current) return;
        const bad = results.filter((ok) => !ok).length;
        if (bad) fail(`${bad === 1 ? "1 file" : `${bad} files`} didn't arrive intact. Ask for ${bad === 1 ? "it" : "them"} to be sent again.`);
        else finish(`All ${list.length === 1 ? "1 file" : `${list.length} files`} received and verified · ${progress!.summary(total)}. Press Save to keep ${list.length === 1 ? "it" : "each one"}.`);
        return;
      }
      case "cancel":
        incoming?.hash.drop();
        return fail(messages.cancelledThere);
      default:
        return;
    }
  });
}

// ---- Page wiring. ----

function setMode(mode: string) {
  sendSide.hidden = mode !== "send";
  receiveSide.hidden = mode !== "receive";
  for (const radio of document.querySelectorAll<HTMLInputElement>("input[name=send-mode]")) radio.checked = radio.value === mode;
}

for (const radio of document.querySelectorAll<HTMLInputElement>("input[name=send-mode]")) {
  radio.addEventListener("change", () => {
    // Switching sides stops whatever this side was doing.
    if (session?.channel?.readyState === "open" && !session.finished) {
      try {
        session.channel.send(encodeControl({ t: "cancel" }));
      } catch {
        // Closing anyway.
      }
    }
    newSession();
    session = undefined;
    show("");
    setMode(radio.value);
    if (radio.value === "receive") codeInput.focus();
  });
}

listenForImages((files) => void startSending(Array.from(files)), () => !sendSide.hidden);
$<HTMLButtonElement>("#pick-folder").addEventListener("click", () => folderPicker.click());
folderPicker.addEventListener("change", () => {
  if (folderPicker.files?.length) void startSending(Array.from(folderPicker.files));
  folderPicker.value = "";
});

receiveSide.addEventListener("submit", (event) => {
  event.preventDefault();
  const code = cleanCode(codeInput.value);
  if (!code) {
    show(messages.badCode, "error");
    return;
  }
  void receiveByCode(code);
});

cancelButton.addEventListener("click", () => {
  if (!session) return;
  const current = session;
  try {
    if (current.channel?.readyState === "open") current.channel.send(encodeControl({ t: "cancel" }));
  } catch {
    // Closing anyway.
  }
  fail(messages.cancelledHere);
});

againButton.addEventListener("click", () => {
  newSession();
  session = undefined;
  transfer.hidden = true;
  show("");
});

const linkedRoom = roomFromHash(location.hash);
if (linkedRoom) {
  history.replaceState(null, "", location.pathname);
  setMode("receive");
  join(newSession(), linkedRoom);
} else {
  // A file chosen on the homepage is ready to send.
  takeFile("/send-files").then((handed) => {
    if (handed && !session) void startSending([handed]);
  }).catch(() => {
    if (!session) show("Could not check for a file from the homepage. You can add it here.");
  });
}

window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  if (session?.channel?.readyState === "open" && !session.finished) {
    try {
      session.channel.send(encodeControl({ t: "cancel" }));
    } catch {
      // The page is closing.
    }
  }
  endSession();
  hashWorker?.terminate();
});
