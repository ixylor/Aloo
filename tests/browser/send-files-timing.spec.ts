import { test, expect, type Page } from "@playwright/test";
import { getTool } from "../../packages/tool-registry/src/index";

// Pairing must not depend on which of two events a busy device handles first. When the
// connection opens, each device closes its pairing-server connection, so the other device hears
// "peer left" from the server. On a slow device that news can arrive before the browser has
// handed the page the new connection; pairing must still go on.
test.skip(getTool("send-files")?.status !== "available", "send-files not built yet");

/** Hands the page each new incoming connection late, as a busy device would. */
async function slowToSeeConnection(page: Page, delayMs: number) {
  await page.addInitScript((delay) => {
    const add = RTCPeerConnection.prototype.addEventListener;
    RTCPeerConnection.prototype.addEventListener = function (this: RTCPeerConnection, type: string, listener: unknown, options?: unknown) {
      if (type === "datachannel" && typeof listener === "function") {
        const inner = listener as (event: Event) => void;
        return add.call(this, type, (event: Event) => void setTimeout(() => inner.call(this, event), delay), options as AddEventListenerOptions);
      }
      return add.call(this, type, listener as EventListener, options as AddEventListenerOptions);
    } as typeof add;
  }, delayMs);
}

/** The browser takes in the other device's answer at once, but tells the page it has done so
 * late, as a busy device can: the connection may open before the page can see the answer. */
async function slowToSeeAnswer(page: Page, delayMs: number) {
  await page.addInitScript((delay) => {
    const proto = RTCPeerConnection.prototype;
    const set: (this: RTCPeerConnection, description: RTCSessionDescriptionInit) => Promise<void> = proto.setRemoteDescription;
    const hidden = new WeakSet<RTCPeerConnection>();
    proto.setRemoteDescription = function (this: RTCPeerConnection, description: RTCSessionDescriptionInit) {
      if (description?.type !== "answer") return set.call(this, description);
      hidden.add(this);
      return set.call(this, description).then(() => new Promise<void>((resolve) => setTimeout(() => {
        hidden.delete(this);
        resolve();
      }, delay)));
    } as typeof proto.setRemoteDescription;
    for (const name of ["remoteDescription", "currentRemoteDescription"] as const) {
      const getter = Object.getOwnPropertyDescriptor(proto, name)!.get!;
      Object.defineProperty(proto, name, {
        configurable: true,
        get(this: RTCPeerConnection) {
          return hidden.has(this) ? null : getter.call(this);
        },
      });
    }
  }, delayMs);
}

test("pairing still works when the sending device sees the answer only after the connection opens", async ({ context }) => {
  test.setTimeout(60_000);
  const sender = await context.newPage();
  await slowToSeeAnswer(sender, 1500);
  await sender.goto("/send-files");
  await sender.locator("#images").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(sender.locator("#pair-code")).toHaveText(/^\d{3} \d{3}$/);
  const code = (await sender.locator("#pair-code").textContent())!.replace(" ", "");

  const receiver = await context.newPage();
  await receiver.goto("/send-files");
  await receiver.getByLabel("Receive files").check();
  await receiver.getByLabel("Code from the other device").fill(code);
  await receiver.getByRole("button", { name: "Connect" }).click();

  await expect(sender.getByRole("button", { name: "Send to this device" })).toBeVisible({ timeout: 20_000 });
  await expect(receiver.locator("#verify-words")).toHaveText(/^[a-z]+ [a-z]+ [a-z]+ [a-z]+$/);
  await expect(sender.locator("#verify-words")).toHaveText((await receiver.locator("#verify-words").textContent())!);
  await sender.getByRole("button", { name: "Send to this device" }).click();
  await receiver.getByRole("button", { name: "Receive 1 file (5 B)" }).click();
  await expect(receiver.locator("#send-status")).toHaveText(/All 1 file received and verified/, { timeout: 20_000 });
  await expect(sender.locator("#send-status")).toHaveText(/All 1 file sent and verified/);
});

test("pairing still works when the receiving device is slow to see the connection", async ({ context }) => {
  test.setTimeout(60_000);
  const sender = await context.newPage();
  await sender.goto("/send-files");
  await sender.locator("#images").setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(sender.locator("#pair-code")).toHaveText(/^\d{3} \d{3}$/);
  const code = (await sender.locator("#pair-code").textContent())!.replace(" ", "");

  const receiver = await context.newPage();
  await slowToSeeConnection(receiver, 1500);
  await receiver.goto("/send-files");
  await receiver.getByLabel("Receive files").check();
  await receiver.getByLabel("Code from the other device").fill(code);
  await receiver.getByRole("button", { name: "Connect" }).click();

  await sender.getByRole("button", { name: "Send to this device" }).click({ timeout: 20_000 });
  await receiver.getByRole("button", { name: "Receive 1 file (5 B)" }).click();
  await expect(receiver.locator("#send-status")).toHaveText(/All 1 file received and verified/, { timeout: 20_000 });
  await expect(sender.locator("#send-status")).toHaveText(/All 1 file sent and verified/);
});
