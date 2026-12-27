import { cleanMessage } from "../../../../../services/signaling/src/rooms";
import { messages } from "../../lib/send-files";

const reasons: Record<string, string> = {
  "not-found": messages.expired, full: messages.full, taken: messages.full,
  expired: messages.expired, "slow-down": messages.slowDown, used: messages.full, locked: messages.locked,
};

/** Connects to the pairing server and handles its messages until the devices are connected. */
export function connectSocket(
  url: string, role: "send" | "receive",
  callbacks: {
    isCurrent: () => boolean;
    stopChecking: () => boolean;
    hasChannel: () => boolean;
    onPeer: (message: { type: string; [key: string]: unknown }) => void;
    fail: (message: string) => void;
  },
) {
  const { isCurrent, stopChecking, hasChannel, onPeer, fail } = callbacks;
  const socket = new WebSocket(url);
  let opened = false;
  socket.addEventListener("open", () => { opened = true; });
  socket.addEventListener("message", (event) => {
    if (!isCurrent() || typeof event.data !== "string") return;
    let message: { type: string; reason?: string };
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    if (message.type === "error") {
      if (message.reason === "slow-down" && hasChannel()) return;
      fail(reasons[String(message.reason)] ?? messages.noServer);
    } else if (["joined", "peer-joined", "peer-left"].includes(message.type)) onPeer({ type: message.type });
    else {
      // Connection messages from the other device are checked again here, as they were on the server.
      const cleaned = cleanMessage(event.data, role === "send" ? "receive" : "send");
      if (cleaned.ok) onPeer(JSON.parse(cleaned.text));
    }
  });
  socket.addEventListener("close", (event) => {
    if (!isCurrent() || stopChecking()) return;
    if (!opened) fail(messages.noServer);
    else if (event.code === 4408) fail(messages.expired);
    else if (event.code !== 1000 && event.code < 4000) fail(messages.noServer);
  });
  return socket;
}
