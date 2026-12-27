import { test, expect, type Page } from "@playwright/test";
import { download, makeImage } from "./helpers";

const flat = async (page: Page, name: string, color: string, width = 1200, height = 800, type = "image/png") => {
  const b64 = await page.evaluate(async ({ color, width, height, type }) => {
    const canvas = new OffscreenCanvas(width, height), c = canvas.getContext("2d")!; if (color !== "clear") { c.fillStyle = color; c.fillRect(0, 0, width, height); }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type })).arrayBuffer()); let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, { color, width, height, type });
  return { name, mimeType: type, buffer: Buffer.from(b64, "base64") };
};
/** Share of changed pixels in each ninth of the photo (left to right, top to bottom), and the strongest change. */
const marks = (page: Page, data: Buffer, base: [number, number, number]) => page.evaluate(async ({ b64, base }) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))])), { width, height } = bitmap;
  const c = new OffscreenCanvas(width, height).getContext("2d")!; c.drawImage(bitmap, 0, 0); const d = c.getImageData(0, 0, width, height).data, cells = Array(9).fill(0); let strongest = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4, change = Math.max(...base.map((v, k) => Math.abs(d[i + k] - v))); strongest = Math.max(strongest, change);
    if (change > 12) cells[Math.min(2, Math.floor(y * 3 / height)) * 3 + Math.min(2, Math.floor(x * 3 / width))]++;
  }
  return { width, height, cells: cells.map((n) => n / (width * height / 9)), strongest };
}, { b64: data.toString("base64"), base });
const input = (page: Page) => page.getByLabel("Choose images").first();
const blue: [number, number, number] = [40, 80, 160];

test("text goes where asked, as strong as asked, on the full-size photo", async ({ page }) => {
  await page.goto("/watermark-image");
  await input(page).setInputFiles(await flat(page, "shop.png", "rgb(40, 80, 160)"));
  await expect(page.getByText("Type the text for your watermark.")).toBeVisible();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);
  await page.getByLabel("Text", { exact: true }).fill("Sharma Studio");
  await page.getByTestId("action").click();
  const saved = await download(page);
  expect(saved.name).toMatch(/^shop.*\.png$/);
  const seen = await marks(page, saved.data, blue);
  expect([seen.width, seen.height]).toEqual([1200, 800]);
  // Bottom right to start with, and nowhere near the top.
  expect(seen.cells[8]).toBeGreaterThan(.01);
  expect(seen.cells.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0]);
  await page.getByRole("combobox", { name: "Place" }).selectOption("top-left");
  await page.getByRole("slider", { name: "Strength" }).fill("100");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await marks(page, (await download(page)).data, blue)).cells[0]).toBeGreaterThan(.01);
  const strong = (await marks(page, (await download(page)).data, blue)).strongest;
  await page.getByRole("slider", { name: "Strength" }).fill("20");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await marks(page, (await download(page)).data, blue)).strongest).toBeLessThan(strong / 2);
  await page.getByLabel("Repeat across the photo").check();
  await expect(page.getByRole("combobox", { name: "Place" })).toBeHidden();
  await page.getByTestId("action").click();
  await expect.poll(async () => (await marks(page, (await download(page)).data, blue)).cells.every((share) => share > .005)).toBe(true);
});

test("a picture as the watermark keeps its see-through parts; several photos and a ZIP", async ({ page }) => {
  await page.goto("/watermark-image");
  await input(page).setInputFiles([await flat(page, "one.png", "rgb(40, 80, 160)"), { name: "two.jpg", mimeType: "image/jpeg", buffer: await makeImage(page, 500, 700) }]);
  await page.getByRole("combobox", { name: "Watermark" }).selectOption("picture");
  await expect(page.getByText("Choose the picture for your watermark.")).toBeVisible();
  // A logo: a red square with a wide see-through border.
  const logo = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(300, 300), c = canvas.getContext("2d")!; c.fillStyle = "#f00"; c.fillRect(100, 100, 100, 100);
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()); let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  });
  await page.getByLabel("Choose a logo or picture").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from(logo, "base64") });
  await page.getByRole("slider", { name: "Size" }).fill("30");
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(2);
  const { cells } = await marks(page, (await download(page)).data, blue);
  const covered = cells.reduce((sum, share) => sum + share, 0) / 9;
  // 30% of 1200 px is a 360 px logo; only its middle ninth (120 x 120) is painted.
  expect(covered).toBeCloseTo(120 * 120 / (1200 * 800), 3);
  const [zip] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download all as ZIP" }).click()]);
  expect(zip.suggestedFilename()).toMatch(/\.zip$/);
});

test("Hindi text, broken files, and a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/watermark-image");
  await input(page).setInputFiles([await flat(page, "a-very-long-name-from-a-phone-camera-2026-12-27.png", "rgb(40, 80, 160)", 600, 400), { name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") }]);
  await page.getByLabel("Text", { exact: true }).fill("शर्मा स्टूडियो © 2026");
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(1);
  await expect(page.getByText(/bad\.jpg.*could not be opened/i)).toBeVisible();
  expect((await marks(page, (await download(page)).data, blue)).cells[8]).toBeGreaterThan(.005);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
