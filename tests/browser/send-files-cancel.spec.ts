import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { getTool } from "../../packages/tool-registry/src/index";

// A cancel travels behind whatever the cancelling device has already queued for the other one.
// On a slow connection that can take several seconds; the connection must stay open until the
// cancel has arrived, so the other device says the transfer was cancelled, not that the
// connection was lost.
test.skip(getTool("send-files")?.status !== "available", "send-files not built yet");

/** Makes everything this page sends leave slowly, as on a slow connection: each message takes
 * its size at `bytesPerSecond`, and at least `perMessageMs`. What waits counts as buffered, as it
 * would in the browser, and is lost if the connection is closed before it has left. */
async function slowConnection(page: Page, bytesPerSecond: number, perMessageMs: number) {
  await page.addInitScript(({ rate, perMessage }) => {
    const proto = RTCDataChannel.prototype;
    const send = proto.send as (this: RTCDataChannel, data: unknown) => void;
    const buffered = Object.getOwnPropertyDescriptor(proto, "bufferedAmount")!.get!;
    interface Item { data: unknown; size: number }
    const links = new Map<RTCDataChannel, { queue: Item[]; bytes: number; busy: boolean }>();
    const linkOf = (channel: RTCDataChannel) => {
      if (!links.has(channel)) links.set(channel, { queue: [], bytes: 0, busy: false });
      return links.get(channel)!;
    };
    const pump = (channel: RTCDataChannel) => {
      const link = linkOf(channel);
      if (link.busy || !link.queue.length) return;
      link.busy = true;
      setTimeout(() => {
        link.busy = false;
        if (channel.readyState !== "open") {
          link.queue = [];
          link.bytes = 0;
          return;
        }
        const before = channel.bufferedAmount;
        const item = link.queue.shift()!;
        link.bytes -= item.size;
        send.call(channel, item.data);
        const threshold = channel.bufferedAmountLowThreshold;
        if (before > threshold && before - item.size <= threshold) channel.dispatchEvent(new Event("bufferedamountlow"));
        pump(channel);
      }, Math.max(perMessage, (link.queue[0].size / rate) * 1000));
    };
    proto.send = function (this: RTCDataChannel, data: unknown) {
      if (this.readyState !== "open") return send.call(this, data);
      // Copied, because the page may hand the bytes on (to a worker) once they are "sent".
      const copy = typeof data === "string" ? data : ArrayBuffer.isView(data) ? (data as Uint8Array).slice() : data instanceof ArrayBuffer ? data.slice(0) : data;
      const size = typeof data === "string" ? new TextEncoder().encode(data).length
        : data instanceof Blob ? data.size : (data as ArrayBufferView | ArrayBuffer).byteLength;
      const link = linkOf(this);
      link.queue.push({ data: copy, size });
      link.bytes += size;
      pump(this);
    } as typeof proto.send;
    Object.defineProperty(proto, "bufferedAmount", {
      configurable: true,
      get(this: RTCDataChannel) {
        return buffered.call(this) + (links.get(this)?.bytes ?? 0);
      },
    });
    (window as unknown as { waitingToLeave: () => { bytes: number; count: number } }).waitingToLeave = () => {
      let bytes = 0, count = 0;
      for (const link of links.values()) {
        bytes += link.bytes;
        count += link.queue.length;
      }
      return { bytes, count };
    };
  }, { rate: bytesPerSecond, perMessage: perMessageMs });
}

const waiting = (page: Page) => page.evaluate(() => (window as unknown as { waitingToLeave: () => { bytes: number; count: number } }).waitingToLeave());

async function pair(context: BrowserContext, path: string, slow: "sender" | "receiver") {
  const sender = await context.newPage();
  const receiver = await context.newPage();
  if (slow === "sender") await slowConnection(sender, 1024 * 1024, 0);
  else await slowConnection(receiver, 1024 * 1024 * 1024, 400);
  await sender.goto("/send-files");
  await sender.locator("#images").setInputFiles(path);
  await expect(sender.locator("#pair-code")).toHaveText(/^\d{3} \d{3}$/);
  const code = (await sender.locator("#pair-code").textContent())!.replace(" ", "");
  await receiver.goto("/send-files");
  await receiver.getByLabel("Receive files").check();
  await receiver.getByLabel("Code from the other device").fill(code);
  await receiver.getByRole("button", { name: "Connect" }).click();
  await sender.getByRole("button", { name: "Send to this device" }).click({ timeout: 30_000 });
  await receiver.getByRole("button", { name: /^Receive 1 file \(/ }).click();
  return { sender, receiver };
}

test("a sender on a slow connection cancels, and the receiver is told so", async ({ context }, testInfo) => {
  test.setTimeout(120_000);
  const path = testInfo.outputPath("large.bin");
  writeFileSync(path, randomBytes(64 * 1024 * 1024));
  const { sender, receiver } = await pair(context, path, "sender");
  await expect(sender.locator("#send-status")).toHaveText(/Sending 1 file/, { timeout: 30_000 });
  // More than 3 seconds of data is waiting to leave ahead of the cancel.
  await expect.poll(async () => (await waiting(sender)).bytes, { timeout: 45_000 }).toBeGreaterThan(3.5 * 1024 * 1024);
  await sender.getByRole("button", { name: "Cancel" }).click();
  await expect(sender.locator("#send-status")).toHaveText("Transfer cancelled.");
  await expect(receiver.locator("#send-status")).toHaveText("The other device cancelled the transfer.", { timeout: 25_000 });
  await expect(receiver.getByRole("link", { name: /^Save/ })).toHaveCount(0);
});

test("a receiver on a slow connection cancels, and the sender is told so", async ({ context }, testInfo) => {
  test.setTimeout(120_000);
  const path = testInfo.outputPath("large.bin");
  writeFileSync(path, randomBytes(64 * 1024 * 1024));
  const { sender, receiver } = await pair(context, path, "receiver");
  await expect(receiver.locator("#send-status")).toHaveText(/Receiving 1 file/, { timeout: 30_000 });
  // More than 3 seconds of messages are waiting to leave ahead of the cancel.
  await expect.poll(async () => (await waiting(receiver)).count, { timeout: 45_000 }).toBeGreaterThanOrEqual(10);
  await receiver.getByRole("button", { name: "Cancel" }).click();
  await expect(receiver.locator("#send-status")).toHaveText("Transfer cancelled.");
  await expect(sender.locator("#send-status")).toHaveText("The other device cancelled the transfer.", { timeout: 25_000 });
  await expect(receiver.getByRole("link", { name: /^Save/ })).toHaveCount(0);
});
