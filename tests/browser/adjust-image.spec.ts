import { test, expect, type Page } from "@playwright/test";
import { download, makeImage } from "./helpers";

/** Left half dark grey-red, right half light grey-blue. */
const halves = async (page: Page, name: string, width = 1200, height = 800, type = "image/png") => {
  const b64 = await page.evaluate(async ({ width, height, type }) => {
    const canvas = new OffscreenCanvas(width, height), c = canvas.getContext("2d")!;
    c.fillStyle = "rgb(110, 70, 70)"; c.fillRect(0, 0, width / 2, height); c.fillStyle = "rgb(170, 170, 210)"; c.fillRect(width / 2, 0, width / 2, height);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type })).arrayBuffer()); let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, { width, height, type });
  return { name, mimeType: type, buffer: Buffer.from(b64, "base64") };
};
/** Size, colours a quarter in from each side, and how many columns the middle edge is spread over. */
const look = (page: Page, data: Buffer) => page.evaluate(async (b64) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))])), { width, height } = bitmap;
  const c = new OffscreenCanvas(width, height).getContext("2d")!; c.drawImage(bitmap, 0, 0);
  const row = c.getImageData(0, height >> 1, width, 1).data, at = (x: number) => [...row.slice(x * 4, x * 4 + 3)];
  const left = at(width >> 2), right = at((width * 3) >> 2); let edge = 0;
  for (let x = 0; x < width; x++) { const v = row[x * 4 + 2]; if (Math.abs(v - left[2]) > 6 && Math.abs(v - right[2]) > 6) edge++; }
  return { width, height, left, right, edge };
}, data.toString("base64"));
const input = (page: Page) => page.locator("input[type=file]").first();
const slider = (page: Page, name: string) => page.getByRole("slider", { name });

test("each slider does what it says to the full-size photo, and Start again undoes it", async ({ page }) => {
  await page.goto("/adjust-image");
  await input(page).setInputFiles(await halves(page, "view.png"));
  await expect(page.getByRole("img", { name: "Preview" })).toBeVisible();
  // Nothing to save until something is changed.
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);

  await slider(page, "Brightness").fill("30");
  await page.getByTestId("action").click();
  const bright = await download(page);
  expect(bright.name).toMatch(/^view.*\.png$/);
  const seen = await look(page, bright.data);
  expect([seen.width, seen.height]).toEqual([1200, 800]);
  expect(seen.left[0]).toBeGreaterThan(125);

  await page.getByRole("button", { name: "Start again" }).click();
  await expect(slider(page, "Brightness")).toHaveValue("0");
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);

  await page.getByLabel("Black and white").check();
  await page.getByTestId("action").click();
  const grey = await look(page, (await download(page)).data);
  for (const [r, g, b] of [grey.left, grey.right]) { expect(r).toBe(g); expect(g).toBe(b); }
  await page.getByLabel("Black and white").uncheck();

  await slider(page, "Blur").fill("60");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data)).edge).toBeGreaterThan(8);
});

test("the preview matches the saved photo", async ({ page }) => {
  await page.goto("/adjust-image");
  await input(page).setInputFiles(await halves(page, "view.png", 2400, 1600));
  await slider(page, "Contrast").fill("40");
  await slider(page, "Saturation").fill("50");
  await page.getByTestId("action").click();
  const saved = await look(page, (await download(page)).data);
  const shown = await page.getByRole("img", { name: "Preview" }).evaluate(async (element) => {
    const source = element as HTMLCanvasElement | HTMLImageElement, width = "naturalWidth" in source ? source.naturalWidth : source.width, height = "naturalHeight" in source ? source.naturalHeight : source.height;
    const c = new OffscreenCanvas(width, height).getContext("2d")!; c.drawImage(source, 0, 0); const at = (x: number) => [...c.getImageData(Math.floor(x * width), height >> 1, 1, 1).data.slice(0, 3)]; return [at(.25), at(.75)];
  });
  for (const [i, side] of [saved.left, saved.right].entries()) for (let c = 0; c < 3; c++) expect(Math.abs(shown[i][c] - side[c])).toBeLessThanOrEqual(4);
});

test("several photos get the same settings, keep their types, and come as a ZIP", async ({ page }) => {
  await page.goto("/adjust-image");
  await input(page).setInputFiles([
    { name: "one.jpg", mimeType: "image/jpeg", buffer: await makeImage(page, 600, 400) }, await halves(page, "two.webp", 500, 300, "image/webp"),
    { name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") }]);
  await slider(page, "Sharpen").fill("40");
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(2);
  await expect(page.getByText(/bad\.jpg.*could not be opened/i)).toBeVisible();
  const [zip] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download all as ZIP" }).click()]);
  expect(zip.suggestedFilename()).toMatch(/\.zip$/);
  expect([...(await download(page)).data.subarray(0, 2)]).toEqual([0xff, 0xd8]);
});

test("sliders work from the keyboard, and the page fits a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/adjust-image");
  await input(page).setInputFiles(await halves(page, "a-very-long-name-from-a-phone-camera-2026-12-27.png"));
  await slider(page, "Brightness").focus();
  await page.keyboard.press("ArrowRight");
  await expect(slider(page, "Brightness")).toHaveValue("1");
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
