import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { getTool } from "../../packages/tool-registry/src/index";

// Two pages in one browser pair through the local pairing server (started by the Playwright
// config) and send files directly to each other.
test.skip(getTool("send-files")?.status !== "available", "send-files not built yet");

const file = (name: string, buffer: Buffer) => ({ name, mimeType: "application/octet-stream", buffer });

async function startSending(context: BrowserContext, files: Parameters<Page["setInputFiles"]>[1]) {
  const sender = await context.newPage();
  await sender.goto("/send-files");
  await sender.locator("#images").setInputFiles(files);
  await expect(sender.locator("#pair-code")).toHaveText(/^\d{3} \d{3}$/);
  return { sender, code: (await sender.locator("#pair-code").textContent())!.replace(" ", "") };
}

async function receiveWithCode(context: BrowserContext, code: string) {
  const receiver = await context.newPage();
  await receiver.goto("/send-files");
  await receiver.getByLabel("Receive files").check();
  await receiver.getByLabel("Code from the other device").fill(code);
  await receiver.getByRole("button", { name: "Connect" }).click();
  return receiver;
}

/** The sender checks the words and says yes; the receiver accepts the files. */
async function approve(sender: Page, receiver: Page) {
  await sender.getByRole("button", { name: "Send to this device" }).click({ timeout: 30_000 });
  await receiver.getByRole("button", { name: /^Receive \d+ files? \(/ }).click();
}

async function saved(page: Page, name: string) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: `Save ${name}` }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), data: Buffer.concat(chunks) };
}

test("two devices pair with a code and send two files, checked byte for byte", async ({ context }) => {
  test.setTimeout(90_000);
  const small = Buffer.from("Hello from the other device\n");
  const big = randomBytes(5 * 1024 * 1024);
  const { sender, code } = await startSending(context, [file("note.txt", small), file("big.bin", big)]);
  await expect(sender.locator("#pair-qr")).toBeVisible();
  const receiver = await receiveWithCode(context, code);
  await approve(sender, receiver);

  await expect(receiver.locator("#send-status").filter({ hasText: /All 2 files received and verified/ })).toBeVisible({ timeout: 60_000 });
  await expect(sender.locator("#send-status").filter({ hasText: /All 2 files sent and verified/ })).toBeVisible();
  await expect(receiver.locator("#send-route")).toHaveText(/Connected directly/);
  await expect(receiver.locator("#file-list li").filter({ hasText: "big.bin" })).toContainText("Verified");
  await expect(sender.locator("#file-list li").filter({ hasText: "note.txt" })).toContainText("Verified");
  console.log(`send-files: ${await receiver.locator("#send-status").textContent()}`);

  const first = await saved(receiver, "note.txt");
  expect(first.name).toBe("note.txt");
  expect(first.data.equals(small)).toBe(true);
  const second = await saved(receiver, "big.bin");
  expect(second.name).toBe("big.bin");
  expect(second.data.equals(big)).toBe(true);
});

test("the link from the QR code connects, and either side can cancel mid-transfer", async ({ context }, testInfo) => {
  test.setTimeout(90_000);
  const path = testInfo.outputPath("large.bin");
  writeFileSync(path, randomBytes(96 * 1024 * 1024));
  const { sender } = await startSending(context, path);
  const link = await sender.locator("#pair-link").getAttribute("href");
  expect(link).toMatch(/\/send-files#room=[0-9a-f]{32}$/);

  const receiver = await context.newPage();
  await receiver.goto(link!);
  await approve(sender, receiver);
  await expect(receiver.locator("#send-status")).toHaveText(/Receiving 1 file/, { timeout: 30_000 });
  await receiver.getByRole("button", { name: "Cancel" }).click();
  await expect(receiver.locator("#send-status")).toHaveText("Transfer cancelled.");
  await expect(sender.locator("#send-status")).toHaveText("The other device cancelled the transfer.");
  await expect(receiver.getByRole("link", { name: /^Save/ })).toHaveCount(0);
});

test("the sender can cancel too", async ({ context }, testInfo) => {
  test.setTimeout(90_000);
  const path = testInfo.outputPath("large.bin");
  writeFileSync(path, randomBytes(96 * 1024 * 1024));
  const { sender, code } = await startSending(context, path);
  const receiver = await receiveWithCode(context, code);
  await approve(sender, receiver);
  await expect(sender.locator("#send-status")).toHaveText(/Sending 1 file/, { timeout: 30_000 });
  await sender.getByRole("button", { name: "Cancel" }).click();
  await expect(sender.locator("#send-status")).toHaveText("Transfer cancelled.");
  await expect(receiver.locator("#send-status")).toHaveText("The other device cancelled the transfer.");
});

test("a wrong or badly typed code gets a plain message", async ({ page }) => {
  await page.goto("/send-files");
  await page.getByLabel("Receive files").check();
  const input = page.getByLabel("Code from the other device");
  await input.fill("12");
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.locator("#send-status")).toHaveText("Type the 6-digit code shown on the other device.");
  await input.fill("000 000");
  await page.getByRole("button", { name: "Connect" }).click();
  await expect(page.locator("#send-status")).toHaveText(/No one is sending with code 000000\. Check the number/);
});

test("an expired link says so", async ({ page }) => {
  await page.goto("/send-files#room=" + "0".repeat(32));
  await expect(page.locator("#send-status")).toHaveText(/This link has expired/);
});

test("a file chosen on the homepage is ready to send", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").first().setInputFiles(file("hello.txt", Buffer.from("hi")));
  await page.getByRole("link", { name: /^send files/i }).first().click();
  await expect(page).toHaveURL(/\/send-files/);
  await expect(page.locator("#pair-code")).toHaveText(/^\d{3} \d{3}$/);
  await expect(page.locator("#send-status")).toContainText("Waiting for the other device… 1 file, 2 B.");
});

test("nothing is sent until the sender says yes to the right device, and a code works once", async ({ context }) => {
  test.setTimeout(90_000);
  const { sender, code } = await startSending(context, [file("secret-plans.txt", Buffer.from("top secret"))]);
  const receiver = await receiveWithCode(context, code);

  // Both screens show the same four words; the sender also sees what kind of device it is.
  await expect(sender.getByRole("button", { name: "Send to this device" })).toBeVisible({ timeout: 30_000 });
  await expect(receiver.locator("#verify-words")).toHaveText(/^[a-z]+ [a-z]+ [a-z]+ [a-z]+$/);
  await expect(sender.locator("#verify-words")).toHaveText((await receiver.locator("#verify-words").textContent())!);
  await expect(sender.locator("#verify-intro")).toHaveText(/^(Windows computer|Mac|Linux computer|Android phone|Android tablet) · Chrome wants to receive your files\.$/);
  await expect(receiver.locator("#send-status")).toHaveText("Connected. Waiting for the other device to say yes…");

  // Before the sender says yes, the receiver knows nothing about the files.
  await expect(receiver.locator("#file-list li")).toHaveCount(0);
  await expect(receiver.getByText("secret-plans.txt")).toHaveCount(0);

  // The code no longer works for anyone else.
  const third = await receiveWithCode(context, code);
  await expect(third.locator("#send-status")).toHaveText(new RegExp(`No one is sending with code ${code}`));

  // "Not this device" turns it away and makes a new code.
  await sender.getByRole("button", { name: "Not this device" }).click();
  await expect(receiver.locator("#send-status")).toHaveText("The sending device didn't accept this connection. Ask for a new code.");
  await expect(sender.locator("#send-status")).toContainText("That device was turned away. Here is a new code.");
  await expect(sender.locator("#pair-code")).toHaveText(/^\d{3} \d{3}$/);
  const newCode = (await sender.locator("#pair-code").textContent())!.replace(" ", "");
  expect(newCode).not.toBe(code);
  await expect(receiver.getByText("secret-plans.txt")).toHaveCount(0);
  await expect(receiver.getByRole("link", { name: /^Save/ })).toHaveCount(0);
});

test("the receiver sees the list and can decline", async ({ context }) => {
  test.setTimeout(90_000);
  const { sender, code } = await startSending(context, [file("a.txt", Buffer.from("aaa")), file("b.txt", Buffer.from("bb"))]);
  const receiver = await receiveWithCode(context, code);
  await sender.getByRole("button", { name: "Send to this device" }).click({ timeout: 30_000 });
  await expect(receiver.getByRole("button", { name: "Receive 2 files (5 B)" })).toBeVisible();
  await expect(receiver.locator("#file-list li")).toHaveCount(2);
  await expect(sender.locator("#send-status")).toHaveText("Waiting for the other device to accept the files…");
  await receiver.getByRole("button", { name: "Don’t receive" }).click();
  await expect(receiver.locator("#send-status")).toHaveText("You chose not to receive the files.");
  await expect(sender.locator("#send-status")).toHaveText("The other device chose not to receive the files.");
  await expect(receiver.getByRole("link", { name: /^Save/ })).toHaveCount(0);
});
