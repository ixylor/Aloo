import { test, expect, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { getTool } from "../../packages/tool-registry/src/index";

test.skip(getTool("checksum")?.status !== "available", "checksum not built yet");

const file = (name: string, data: string | Buffer) =>
  ({ name, mimeType: "application/octet-stream", buffer: Buffer.isBuffer(data) ? data : Buffer.from(data) });
const sha512 = (data: string) => createHash("sha512").update(data).digest("hex");

test("shows Does not match for a wrong value, ignoring case and spaces for a right one", async ({ page }) => {
  await page.goto("/checksum");
  await page.locator("input[type=file]").first().setInputFiles(file("check.txt", "123456789"));
  await expect(page.getByText("cbf43926")).toBeVisible();
  const expected = page.getByLabel("Compare with expected value");
  await expected.fill("cbf43927");
  await expect(page.getByRole("status").filter({ hasText: "Does not match" })).toBeVisible();
  await expected.fill(" CBF4 3926 ");
  await expect(page.getByRole("status").filter({ hasText: /^Match/ })).toBeVisible();
  await expected.fill("not a checksum");
  await expect(page.getByText(/does not look like/i)).toBeVisible();
});

test("pasting a SHA-512 value makes the SHA-512 checksum and compares it", async ({ page }) => {
  await page.goto("/checksum");
  await page.locator("input[type=file]").first().setInputFiles(file("check.txt", "123456789"));
  await expect(page.getByText("cbf43926")).toBeVisible();
  await page.getByLabel("Compare with expected value").fill(sha512("123456789").toUpperCase());
  await expect(page.getByRole("checkbox", { name: "SHA-512" })).toBeChecked();
  await expect(page.getByText(sha512("123456789"))).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^Match/ })).toBeVisible();
});

test("checks several files, adds SHA-1 on request, and copies a value", async ({ page, context, browserName }) => {
  await page.goto("/checksum");
  await page.locator("input[type=file]").first().setInputFiles([file("a.txt", "abc"), file("b.txt", "")]);
  await expect(page.getByText("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")).toBeVisible();
  await expect(page.getByText("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")).toBeVisible();
  await page.getByRole("checkbox", { name: /SHA-1 \(older, for checking old downloads\)/ }).check();
  await expect(page.getByText("a9993e364706816aba3e25717850c26c9cd0d89d")).toBeVisible();
  await expect(page.getByText("da39a3ee5e6b4b0d3255bfef95601890afd80709")).toBeVisible();
  await page.getByLabel("Compare with expected value").fill("A9993E364706816ABA3E25717850C26C9CD0D89D");
  await expect(page.getByRole("status").filter({ hasText: "Match: a.txt" })).toBeVisible();
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copy SHA-256 of a.txt" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  }
});

/** Gives the page a file made inside the browser, so a large test file needs no disk space. */
async function addBrowserMadeFile(page: Page, megabytes: number) {
  await page.evaluate((megabytes) => {
    const piece = new Uint8Array(8 * 1024 * 1024);
    for (let offset = 0; offset < piece.length; offset += 65536) crypto.getRandomValues(piece.subarray(offset, offset + 65536));
    const parts = Array.from({ length: megabytes / 8 }, (_, index) => { piece[0] = index; return piece.slice(); });
    const transfer = new DataTransfer();
    transfer.items.add(new File(parts, "large.bin"));
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
    input.files = transfer.files;
    input.dispatchEvent(new Event("change"));
  }, megabytes);
}

test("large files stream in pieces and report the speed", async ({ page }) => {
  test.skip(test.info().project.name !== "chromium", "one browser is enough");
  await page.goto("/checksum");
  await addBrowserMadeFile(page, 64);
  await expect(page.getByText(/large\.bin · 64 MB · checked in [\d.]+ s \(\d+ MB\/s\)/)).toBeVisible({ timeout: 60000 });
});

// Speed check, run on demand: CHECKSUM_SPEED=1 npx playwright test checksum --workers 1 -g "200 MB" --project chromium
test("SHA-256 speed on a 200 MB file", async ({ page }) => {
  test.skip(!process.env.CHECKSUM_SPEED || test.info().project.name !== "chromium", "set CHECKSUM_SPEED=1 to measure");
  test.setTimeout(180000);
  await page.goto("/checksum");
  await page.getByRole("checkbox", { name: "CRC32" }).uncheck();
  await addBrowserMadeFile(page, 200);
  const line = page.getByText(/large\.bin · 200 MB · checked in/);
  await expect(line).toBeVisible({ timeout: 170000 });
  console.log(`SHA-256, 200 MB: ${await line.textContent()}`);
});
