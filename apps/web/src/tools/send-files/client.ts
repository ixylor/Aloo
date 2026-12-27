import { runTask } from "../../../../../packages/worker-runtime/src/index";
import { formatBytes } from "../../lib/format";
import { takeFile } from "../../lib/saved-data";
import { qrPath } from "../../lib/qr";
import {
  checkTransfer, chunks, cleanCode, closeWhenDelivered, describeDevice, describeRoute, encodeControl, fingerprintsOf, iceServers, isFileReadError, listMessages,
  maxFiles, messages, parseControl, pieceSize, readSize, receiveWindow, roomFromHash, signalUrl, timeLeft, transferStats,
  uniqueNames, verificationWords, waitForRoom, type Control, type FileInfo,
} from "../../lib/send-files";
import { cleanMessage } from "../../../../../services/signaling/src/rooms";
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
const verify = $<HTMLElement>("#verify");
const verifyIntro = $<HTMLElement>("#verify-intro");
const verifyWords = $<HTMLElement>("#verify-words");
const verifyNote = $<HTMLElement>("#verify-note");
const verifyActions = $<HTMLElement>("#verify-actions");
const approveButton = $<HTMLButtonElement>("#approve");
const refuseButton = $<HTMLButtonElement>("#refuse");
const offerActions = $<HTMLElement>("#offer-actions");
const acceptButton = $<HTMLButtonElement>("#accept");
const declineButton = $<HTMLButtonElement>("#decline");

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
  verify.hidden = true;
  verifyActions.hidden = true;
  offerActions.hidden = true;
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
  // Give a last message (cancel, turned away) time to arrive: it waits behind any data still on
  // its way. Closing earlier would throw it away, and the other device would only see the
  // connection drop. The connection closes once the other device has answered, or after a time.
  const close = () => {
    current.channel?.close();
    current.peer?.close();
  };
  if (current.channel) closeWhenDelivered(current.channel, close);
  else close();
}

/** Sends a message if the connection is still open; a failure here only means it is closing. */
function tell(channel: RTCDataChannel | undefined, message: Control) {
  try {
    if (channel?.readyState === "open") channel.send(encodeControl(message));
  } catch {
    // Closing anyway.
  }
}

function fail(text: string) {
  if (!session) return;
  session.finished = true;
  endSession();
  show(text, "error");
  pairing.hidden = true;
  verify.hidden = true;
  offerActions.hidden = true;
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
  expired: messages.expired, "slow-down": messages.slowDown, used: messages.full, locked: messages.locked,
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
    if (!message || typeof message !== "object") return;
    if (message.type === "error") {
      if (message.reason === "slow-down" && current.channel) return;
      fail(reasons[String(message.reason)] ?? messages.noServer);
    } else if (["joined", "peer-joined", "peer-left"].includes(message.type)) onPeer({ type: message.type });
    else {
      // Connection messages from the other device are checked again here, as they were on the server.
      const cleaned = cleanMessage(event.data, role === "send" ? "receive" : "send");
      if (cleaned.ok) onPeer(JSON.parse(cleaned.text));
    }
  });
  socket.addEventListener("close", (event) => {
    if (session !== current || current.channel?.readyState === "open" || current.finished) return;
    if (!opened) fail(messages.noServer);
    else if (event.code === 4408) fail(messages.expired);
    else if (event.code !== 1000 && event.code < 4000) fail(messages.noServer);
  });
}

function makePeer(current: Session, onChannel: (channel: RTCDataChannel, peer: RTCPeerConnection) => void) {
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
    const opened = () => {
      if (session !== current) return;
      clearTimeout(current.timer);
      // The devices are connected; the pairing server is no longer needed.
      current.socket?.close(1000);
      pairing.hidden = true;
      void showRoute(current, peer);
      onChannel(channel, peer);
    };
    // A busy device may be handed the connection only after it has opened.
    if (channel.readyState === "open") opened();
    else channel.addEventListener("open", opened, { once: true });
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

// ---- Checking the other device. ----

/** The fingerprints in a description, preferring the one in use over one still being agreed. */
const fingerprintsIn = (current: RTCSessionDescription | null, latest: RTCSessionDescription | null) =>
  fingerprintsOf(current?.sdp ?? "") || fingerprintsOf(latest?.sdp ?? "");

/** Both devices' fingerprints. On a busy device the connection can open before the page has been
 * told the other device's answer was taken in, so this waits for it a little (up to 5 seconds). */
function fingerprints(peer: RTCPeerConnection, stop: AbortSignal) {
  const read = () => ({
    local: fingerprintsIn(peer.currentLocalDescription, peer.localDescription),
    remote: fingerprintsIn(peer.currentRemoteDescription, peer.remoteDescription),
  });
  const now = read();
  if (now.local && now.remote) return Promise.resolve(now);
  return new Promise<{ local: string; remote: string }>((resolve, reject) => {
    const check = () => {
      const found = read();
      if (found.local && found.remote) done(undefined, found);
    };
    const onAbort = () => done(stop.reason);
    const poll = setInterval(check, 100);
    const timer = setTimeout(() => done(new Error("Missing fingerprint.")), 5000);
    function done(error: unknown, found?: { local: string; remote: string }) {
      clearInterval(poll);
      clearTimeout(timer);
      peer.removeEventListener("signalingstatechange", check);
      peer.removeEventListener("connectionstatechange", check);
      stop.removeEventListener("abort", onAbort);
      if (found) resolve(found);
      else reject(error);
    }
    if (stop.aborted) return done(stop.reason);
    peer.addEventListener("signalingstatechange", check);
    peer.addEventListener("connectionstatechange", check);
    stop.addEventListener("abort", onAbort, { once: true });
  });
}

/** The words both devices show, from both fingerprints (the sender's first). */
async function wordsFor(peer: RTCPeerConnection, role: "send" | "receive", stop: AbortSignal) {
  const { local, remote } = await fingerprints(peer, stop);
  return role === "send" ? verificationWords(local, remote) : verificationWords(remote, local);
}

/** Collects control messages from the other device in order, so a step can wait for the next
 * one. A cancel ends the session at any time. */
function inbox(current: Session, channel: RTCDataChannel, direct: (message: Control) => boolean) {
  const queue: Control[] = [];
  let waiter: ((message: Control) => void) | undefined;
  channel.addEventListener("message", (event) => {
    if (session !== current || current.finished || typeof event.data !== "string") return;
    const message = parseControl(event.data);
    if (!message) return;
    if (message.t === "cancel") {
      // Saying it arrived lets the other device close the connection now.
      tell(channel, { t: "cancel-ack" });
      return fail(messages.cancelledThere);
    }
    if (direct(message)) return;
    if (waiter) {
      const resolve = waiter;
      waiter = undefined;
      resolve(message);
    } else if (queue.push(message) > 64) fail(messages.lost);
  });
  return {
    next() {
      if (queue.length) return Promise.resolve(queue.shift()!);
      return new Promise<Control>((resolve, reject) => {
        const { signal } = current.abort;
        if (signal.aborted) return reject(signal.reason);
        waiter = resolve;
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    },
  };
}

/** Resolves when one of the buttons is pressed, with its index. */
function choice(current: Session, buttons: HTMLButtonElement[]) {
  return new Promise<number>((resolve, reject) => {
    const { signal } = current.abort;
    const listeners = buttons.map((button, index) => () => {
      done();
      resolve(index);
    });
    const done = () => buttons.forEach((button, index) => button.removeEventListener("click", listeners[index]));
    buttons.forEach((button, index) => button.addEventListener("click", listeners[index]));
    signal.addEventListener("abort", () => {
      done();
      reject(signal.reason);
    }, { once: true });
  });
}

const count = (n: number) => (n === 1 ? "1 file" : `${n.toLocaleString("en")} files`);

// ---- Sending. ----

async function startSending(files: File[], note = "") {
  if (!files.length) return;
  const current = newSession();
  const list = files.map((file) => ({ name: file.webkitRelativePath || file.name, size: file.size }));
  const problem = checkTransfer(list);
  if (problem) return fail(problem);
  show("Getting a code…");
  let created: { code: string; room: string };
  try {
    const response = await fetch(`${server}/rooms`, { method: "POST", signal: current.abort.signal });
    if (response.status === 429) return fail(messages.slowDown);
    if (!response.ok) throw new Error(String(response.status));
    created = await response.json();
    if (!/^\d{6}$/.test(created.code) || !/^[0-9a-f]{32}$/.test(created.room)) throw new Error("Unexpected reply.");
  } catch {
    if (session === current) fail(messages.noServer);
    return;
  }
  if (session !== current) return;
  pairCode.textContent = `${created.code.slice(0, 3)} ${created.code.slice(3)}`;
  const link = `${location.origin}/send-files#room=${created.room}`;
  pairLink.href = link;
  pairing.hidden = false;
  show(`${note ? note + " " : ""}Waiting for the other device… ${count(files.length)}, ${formatBytes(list.reduce((sum, file) => sum + file.size, 0))}.`);
  void drawQr(link, current);

  let answered = false;
  openSocket(current, created.room, "send", async (message) => {
    if (message.type === "peer-joined") {
      const made = makePeer(current, (channel, peer) => void sendAll(current, channel, peer, files, list));
      if (!made) return;
      made.ready(made.peer.createDataChannel("files", { ordered: true }));
      const offer = await made.peer.createOffer();
      await made.peer.setLocalDescription(offer);
      signal({ type: "offer", description: { type: "offer", sdp: made.peer.localDescription!.sdp } });
    } else if (message.type === "answer" && current.peer && !current.peer.remoteDescription) {
      answered = true;
      await current.peer.setRemoteDescription(message.description as RTCSessionDescriptionInit).catch(() => fail(messages.noDirect));
      await flushIce(current);
    } else if (message.type === "ice") {
      await addIce(current, message.candidate as RTCIceCandidateInit);
    } else if (message.type === "peer-left" && current.channel?.readyState !== "open"
      && (!current.peer || !answered || ["failed", "closed"].includes(current.peer.connectionState))) {
      // A code works for one device only, so a device that left before answering needs a new
      // code. One that has answered is still connecting: it leaves the pairing server as soon
      // as its side of the connection opens, which can be before this side's opens or before
      // this page has been told the connection state changed. It is given until the connection
      // timer runs out.
      void startSending(files, "The other device left. Here is a new code.");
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

async function sendAll(current: Session, channel: RTCDataChannel, peer: RTCPeerConnection, files: File[], list: FileInfo[]) {
  const { signal: stop } = current.abort;
  const total = list.reduce((sum, file) => sum + file.size, 0);
  const checked = new Map<number, boolean>();
  let acked = 0;
  let onAck: (() => void) | undefined;
  let allChecked: () => void;
  const everyFileChecked = new Promise<void>((resolve) => { allChecked = resolve; });
  let sending = false;

  const messagesIn = inbox(current, channel, (message) => {
    if (!sending) return false;
    if (message.t === "ack") {
      acked = Math.max(acked, message.n);
      onAck?.();
      return true;
    }
    if (message.t !== "checked" || !current.rows[message.i] || checked.has(message.i)) return true;
    checked.set(message.i, message.ok);
    setRow(current.rows[message.i], message.ok ? "Verified" : messages.changed, message.ok ? "done" : "error");
    if (checked.size === files.length) allChecked();
    return true;
  });
  /** Waits until the receiver has stored enough that sending more stays within its window. */
  const roomAtReceiver = (sent: number) => new Promise<void>((resolve, reject) => {
    const check = () => {
      if (stop.aborted) return reject(stop.reason);
      if (channel.readyState !== "open") return reject(new Error("The connection closed."));
      if (sent - acked <= receiveWindow) {
        onAck = undefined;
        resolve();
      }
    };
    onAck = check;
    check();
  });

  try {
    // 1. The receiving device says what it is; the sender checks the words and decides.
    show("Connected. Checking the other device…");
    let words: string;
    try {
      words = await wordsFor(peer, "send", stop);
    } catch (error) {
      if (stop.aborted) throw error;
      if (session === current && !current.finished) fail(messages.notChecked);
      return;
    }
    let hello: Control;
    do hello = await messagesIn.next(); while (hello.t !== "hello");
    if (session !== current) return;
    verifyIntro.textContent = `${hello.device} wants to receive your files.`;
    verifyWords.textContent = words;
    verifyNote.textContent = "Check that the other device shows the same words. If it doesn’t, or you don’t know this device, press Not this device.";
    verifyActions.hidden = false;
    verify.hidden = false;
    show("Is this the right device?");
    approveButton.focus();
    if (await choice(current, [approveButton, refuseButton]) === 1) {
      channel.send(encodeControl({ t: "reject" }));
      void startSending(files, messages.turnedAway);
      return;
    }
    verify.hidden = true;

    // 2. Only now does the other device learn the names and sizes, and it accepts or declines.
    for (const part of listMessages(list)) channel.send(encodeControl(part));
    show("Waiting for the other device to accept the files…");
    let answer: Control;
    do answer = await messagesIn.next(); while (answer.t !== "accept" && answer.t !== "decline");
    if (answer.t === "decline") return fail(messages.declinedThere);

    // 3. The files.
    sending = true;
    makeRows(current, list, list.map(({ name }) => name));
    show(`Sending ${count(files.length)}…`);
    const progress = progressReporter(total);
    const piece = pieceSize(peer.sctp?.maxMessageSize);
    let done = 0;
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
          await roomAtReceiver(done + buffer.byteLength);
          for (const bytes of chunks(new Uint8Array(buffer), piece)) {
            await waitForRoom(channel, stop);
            channel.send(bytes);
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
    if (bad) fail(`${count(bad)} didn't arrive intact. Try sending again.`);
    else finish(`All ${count(files.length)} sent and verified · ${progress.summary(total)}`);
  } catch (error) {
    if (session !== current || current.finished) return;
    if (error instanceof DOMException && error.name === "AbortError") return;
    fail(isFileReadError(error) ? messages.unreadable
      : error instanceof Error && error.message === "The connection closed." ? messages.lost
      : messages.sendFailed);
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
    if (!/^[0-9a-f]{32}$/.test(room)) throw new Error("Unexpected reply.");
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
    else if (message.type === "offer" && !current.peer) {
      const made = makePeer(current, (channel, peer) => void receiveAll(current, channel, peer));
      if (!made) return;
      made.peer.addEventListener("datachannel", (event) => made.ready(event.channel), { once: true });
      try {
        await made.peer.setRemoteDescription(message.description as RTCSessionDescriptionInit);
        await flushIce(current);
        await made.peer.setLocalDescription(await made.peer.createAnswer());
        signal({ type: "answer", description: { type: "answer", sdp: made.peer.localDescription!.sdp } });
      } catch {
        fail(messages.noDirect);
      }
    } else if (message.type === "ice") {
      await addIce(current, message.candidate as RTCIceCandidateInit);
    } else if (message.type === "peer-left" && current.channel?.readyState !== "open"
      && (!current.peer || ["failed", "closed"].includes(current.peer.connectionState))) {
      // The sending device leaves the pairing server as soon as the direct connection opens, and
      // this device may hear that before the browser hands it the connection. So once the
      // devices are connecting they are given until the connection timer runs out, as on the
      // sending side.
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

async function receiveAll(current: Session, channel: RTCDataChannel, peer: RTCPeerConnection) {
  let list: FileInfo[] = [];
  let expected: { count: number; bytes: number } | undefined;
  let names: string[] = [];
  let accepted = false;
  let incoming: Incoming | undefined;
  let nextIndex = 0;
  let total = 0;
  let done = 0;
  let stored = 0;
  let progress: ReturnType<typeof progressReporter> | undefined;
  const checks: Promise<boolean>[] = [];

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
    const bytes = file.pendingBytes;
    file.pending = [];
    file.pendingBytes = 0;
    // Tell the sender once this part is stored and checked, so it never runs far ahead.
    file.hash.add(parts).then(() => {
      stored += bytes;
      if (session === current && channel.readyState === "open") channel.send(encodeControl({ t: "ack", n: stored }));
    }).catch(() => {});
  }

  async function check(file: Incoming, sha256: string) {
    const row = current.rows[file.index];
    setRow(row, "checking");
    let ok = false;
    try {
      ok = (await file.hash.finish()) === sha256;
    } catch {
      ok = false;
    }
    if (session !== current) return ok;
    if (ok) {
      const url = URL.createObjectURL(new Blob(file.parts));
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
      // A file that doesn't match is never offered for saving.
      file.parts = [];
      setRow(row, messages.changed, "error");
    }
    if (channel.readyState === "open") channel.send(encodeControl({ t: "checked", i: file.index, ok }));
    return ok;
  }

  async function offered() {
    total = expected!.bytes;
    names = uniqueNames(list.map(({ name }) => name));
    makeRows(current, list, names);
    verify.hidden = true;
    acceptButton.textContent = `Receive ${count(list.length)} (${formatBytes(total)})`;
    offerActions.hidden = false;
    show("Check the files below.");
    acceptButton.focus();
    let picked: number;
    try {
      picked = await choice(current, [acceptButton, declineButton]);
    } catch {
      return;
    }
    offerActions.hidden = true;
    if (picked === 1) {
      channel.send(encodeControl({ t: "decline" }));
      return fail(messages.declinedHere);
    }
    accepted = true;
    progress = progressReporter(total);
    channel.send(encodeControl({ t: "accept" }));
    show(`Receiving ${count(list.length)}, ${formatBytes(total)}…`);
  }

  channel.addEventListener("message", async (event) => {
    if (session !== current || current.finished) return;
    if (typeof event.data !== "string") {
      const data = event.data as ArrayBuffer;
      if (!accepted || !incoming || incoming.received + data.byteLength > incoming.size) return broken();
      incoming.pending.push(data);
      incoming.received += data.byteLength;
      incoming.pendingBytes += data.byteLength;
      done += data.byteLength;
      if (incoming.pendingBytes >= readSize) flush(incoming);
      current.rows[incoming.index].progress.value = incoming.received / incoming.size;
      progress?.update(done);
      return;
    }
    const message = parseControl(event.data);
    if (!message) return broken();
    switch (message.t) {
      case "list":
      case "more": {
        const complete = expected && list.length === expected.count;
        if ((message.t === "list") === !!expected || complete) return broken();
        if (message.t === "list") {
          const sum = message.files.reduce((all, file) => all + file.size, 0);
          expected = { count: message.count ?? message.files.length, bytes: message.bytes ?? sum };
        }
        if (list.length + message.files.length > Math.min(expected!.count, maxFiles)) return broken();
        list = list.concat(message.files);
        if (list.length < expected!.count) return;
        // The announced total must be exactly the sum of the sizes.
        if (list.reduce((all, file) => all + file.size, 0) !== expected!.bytes) return broken();
        const problem = checkTransfer(list);
        if (problem) {
          channel.send(encodeControl({ t: "decline" }));
          return fail(problem);
        }
        return void offered();
      }
      case "reject":
        return fail(messages.notAccepted);
      case "file":
        if (!accepted || incoming || message.i !== nextIndex || list[message.i]?.size !== message.size) return broken();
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
        if (!accepted || incoming || nextIndex !== list.length) return broken();
        progress?.update(total, true);
        const results = await Promise.all(checks);
        if (session !== current) return;
        const bad = results.filter((ok) => !ok).length;
        if (bad) fail(`${count(bad)} didn't arrive intact. Ask for ${bad === 1 ? "it" : "them"} to be sent again.`);
        else finish(`All ${count(list.length)} received and verified · ${progress!.summary(total)}. Press Save to keep ${list.length === 1 ? "it" : "each one"}.`);
        return;
      }
      case "cancel":
        incoming?.hash.drop();
        tell(channel, { t: "cancel-ack" });
        return fail(messages.cancelledThere);
      default:
        return;
    }
  });

  // Say what this device is, and show the words to compare with the sending device.
  channel.send(encodeControl({ t: "hello", device: describeDevice(navigator.userAgent) }));
  try {
    const words = await wordsFor(peer, "receive", current.abort.signal);
    if (session !== current || accepted || list.length) return;
    verifyIntro.textContent = "Check that the sending device shows these words:";
    verifyWords.textContent = words;
    verifyNote.textContent = "Waiting for the other device to say yes…";
    verify.hidden = false;
    show("Connected. Waiting for the other device to say yes…");
  } catch {
    if (session !== current || current.finished) return;
    try {
      channel.send(encodeControl({ t: "cancel" }));
    } catch {
      // Closing anyway.
    }
    fail(messages.notChecked);
  }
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
  tell(session.channel, { t: "cancel" });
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
