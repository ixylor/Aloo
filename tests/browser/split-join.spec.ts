import { test, expect, type Page } from "@playwright/test";
import { createHash } from "node:crypto";

const file = (name: string, data: Buffer | string) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.isBuffer(data) ? data : Buffer.from(data) });
const results = (page: Page) => page.getByRole("region", { name: "Results" });

async function save(page: Page, name: RegExp | string) {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name }).click()]);
  const chunks: Buffer[] = []; for await (const c of (await dl.createReadStream())!) chunks.push(c as Buffer);
  return { name: dl.suggestedFilename(), data: Buffer.concat(chunks) };
}

test("splits by number of parts, saves them all, and shows how to join them", async ({ page }) => {
  const data = Buffer.from(Array.from({ length: 1000 }, (_, i) => i & 255));
  await page.goto("/split-file");
  await page.locator("input[type=file]").first().setInputFiles(file("my notes.txt", data));
  await page.getByLabel("Number of parts").fill("3");
  await page.getByTestId("action").click();
  await expect(results(page).getByText("3 parts of my notes.txt")).toBeVisible();
  const last = await save(page, "Download my notes.txt.003");
  expect(last.data.equals(data.subarray(667))).toBe(true);
  await expect(page.locator("#join-windows")).toHaveText('copy /b "my notes.txt.001"+"my notes.txt.002"+"my notes.txt.003" "my notes.txt"');
  await expect(page.locator("#join-unix")).toHaveText('cat "my notes.txt".[0-9]* > "my notes.txt"');
  const names: string[] = [];
  page.on("download", (dl) => names.push(dl.suggestedFilename()));
  await page.getByRole("button", { name: "Download all" }).click();
  await expect.poll(() => names.length, { timeout: 10000 }).toBe(3);
  expect(names).toEqual(["my notes.txt.001", "my notes.txt.002", "my notes.txt.003"]);
  await page.getByLabel("Part size").fill("2 KB");
  await expect(page.getByText(/already fits in one part/)).toBeVisible();
  await expect(page.getByLabel("Number of parts")).toHaveValue("");
});

test("join explains missing and doubled parts, then shows the checksum when asked", async ({ page }) => {
  await page.goto("/join-files");
  const picker = page.locator("input[type=file]").first();
  await picker.setInputFiles([file("a.bin.003", "ccc"), file("a.bin.001", "aaa")]);
  await expect(results(page).getByText("Part .002 is missing. Add it to put the file back together.")).toBeVisible();
  await picker.setInputFiles([file("a.bin.002", "bbb")]);
  await page.getByTestId("action").click();
  await expect(results(page).getByText("3 parts joined into a.bin")).toBeVisible();
  await expect(results(page).getByText(/SHA-256/)).toHaveCount(0);
  await page.getByLabel(/Also show checksum/).check();
  await page.getByTestId("action").click();
  const sum = createHash("sha256").update("aaabbbccc").digest("hex");
  await expect(results(page).getByText(sum)).toBeVisible({ timeout: 10000 });
  const joined = await save(page, "Download a.bin");
  expect(joined.data.toString()).toBe("aaabbbccc");
  await picker.setInputFiles([file("a.bin.002", "bbbb")]);
  await expect(results(page).getByText(/Part \.002 was added twice/)).toBeVisible();
  await page.getByRole("button", { name: "Start over" }).click();
  await expect(results(page)).toBeHidden();
});
