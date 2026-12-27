import { test, expect, type Page } from "@playwright/test";
import { getTool } from "../../packages/tool-registry/src/index";

const needs = (id: string) => test.skip(getTool(id)?.status !== "available", `${id} not built yet`);
const file = (name: string, data: Buffer | string) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.isBuffer(data) ? data : Buffer.from(data) });

async function downloadAll(page: Page, count: number) {
  const out: { name: string; data: Buffer }[] = [];
  const links = page.getByRole("link", { name: /download/i });
  await expect(links.first()).toBeVisible();
  for (let i = 0; i < count; i++) {
    const [dl] = await Promise.all([page.waitForEvent("download"), links.nth(i).click()]);
    const chunks: Buffer[] = []; for await (const c of (await dl.createReadStream())!) chunks.push(c as Buffer);
    out.push({ name: dl.suggestedFilename(), data: Buffer.concat(chunks) });
  }
  return out;
}

test.describe("hex-viewer", () => {
  test.beforeEach(() => needs("hex-viewer"));
  test("shows offset, hex and text columns", async ({ page }) => {
    await page.goto("/hex-viewer");
    await page.locator("input[type=file]").first().setInputFiles(file("a.bin", Buffer.from("Hello, Alloo!\x00\x01\x02\xff")));
    await expect(page.getByText(/48 65 6c 6c 6f/i).first()).toBeVisible();
    await expect(page.getByText("Hello, Alloo!").first()).toBeVisible();
    await expect(page.getByText(/00000000/).first()).toBeVisible();
  });
  test("jumps to an offset in a big file without reading it all", async ({ page }) => {
    await page.goto("/hex-viewer");
    const big = Buffer.alloc(4 * 1024 * 1024, 0x41); big.write("MARKER", 3 * 1024 * 1024);
    await page.locator("input[type=file]").first().setInputFiles(file("big.bin", big));
    await page.getByLabel(/go to|offset/i).first().fill((3 * 1024 * 1024).toString(16));
    await page.keyboard.press("Enter");
    await expect(page.getByText(/4d 41 52 4b 45 52/i).first()).toBeVisible();
  });
});

test.describe("split-file and join-files", () => {
  test.beforeEach(() => { needs("split-file"); needs("join-files"); });
  test("split into parts, join them back byte-identical", async ({ page }) => {
    const data = Buffer.alloc(250 * 1024); for (let i = 0; i < data.length; i++) data[i] = (i * 7) & 255;
    await page.goto("/split-file");
    await page.locator("input[type=file]").first().setInputFiles(file("movie.bin", data));
    await page.getByLabel(/part size|size of each/i).first().fill("100 KB");
    await page.getByTestId("action").click();
    const parts = await downloadAll(page, 3);
    expect(parts.map((p) => p.name)).toEqual(["movie.bin.001", "movie.bin.002", "movie.bin.003"]);
    expect(parts[0].data.length).toBe(100 * 1024);
    await page.goto("/join-files");
    await page.locator("input[type=file]").first().setInputFiles([...parts].reverse().map((p) => file(p.name, p.data)));
    await page.getByTestId("action").click();
    const [joined] = await downloadAll(page, 1);
    expect(joined.name).toBe("movie.bin");
    expect(joined.data.equals(data)).toBe(true);
  });
});
