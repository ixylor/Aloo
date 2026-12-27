import { test, expect, type Page } from "@playwright/test";
import { download, imageInfo, makeImage } from "./helpers";

const input = (page: Page) => page.locator("input[type=file]").first();
const inkIn = (page: Page, data: Buffer) => page.evaluate(async (b64) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))])); const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!; context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height); let ink = 0, clear = 0; for (let i = 0; i < data.length; i += 4) { if (data[i + 3] < 10) clear++; else if (data[i] < 110 && data[i + 3] > 128) ink++; }
  return { width: bitmap.width, height: bitmap.height, ink, corner: [...data.slice(0, 4)], clear: clear / (data.length / 4) };
}, data.toString("base64"));
async function stroke(page: Page, points: [number, number][]) {
  const pad = page.getByRole("img", { name: "Draw your signature here" });
  await pad.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + points[0][0] * box.width, box.y + points[0][1] * box.height); await page.mouse.down();
  for (const [x, y] of points.slice(1)) await page.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps: 5 });
  await page.mouse.up();
}

test("signature maker: draw, undo, see-through PNG or white JPG at a form's size", async ({ page }) => {
  await page.goto("/signature-maker");
  await expect(page.getByRole("link", { name: /^Download/ })).toHaveCount(0);
  await stroke(page, [[.2, .6], [.35, .3], [.5, .7]]);
  await stroke(page, [[.55, .5], [.8, .5]]);
  const png = await download(page);
  expect(png.name).toBe("signature.png");
  const both = await inkIn(page, png.data);
  expect(both.ink).toBeGreaterThan(200);
  expect(both.clear).toBeGreaterThan(.5);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await inkIn(page, (await download(page)).data)).width).toBeLessThan(both.width);
  await page.getByLabel("Save as").selectOption("jpg");
  await page.getByLabel("Size for").selectOption("ibps-signature");
  await expect.poll(async () => (await download(page)).name).toBe("signature.jpg");
  const jpg = await download(page), seen = await inkIn(page, jpg.data);
  expect([seen.width, seen.height]).toEqual([140, 60]);
  expect(Math.min(...seen.corner)).toBeGreaterThan(245);
  expect(jpg.data.length).toBeGreaterThanOrEqual(10 * 1024);
  expect(jpg.data.length).toBeLessThanOrEqual(20_000);
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(page.getByRole("link", { name: /^Download/ })).toHaveCount(0);
  await expect(page.getByText(/only.*your own signature/i)).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toMatch(/data:image/);
});

test("photo DPI: shows it, changes it, and the picture stays exactly the same", async ({ page }) => {
  await page.goto("/photo-dpi");
  const original = await makeImage(page, 600, 300);
  await input(page).setInputFiles({ name: "scan.jpg", mimeType: "image/jpeg", buffer: original });
  await page.getByLabel("New DPI").fill("300");
  await expect(page.getByText(/prints at 50\.8 × 25\.4 mm/i)).toBeVisible();
  await page.getByTestId("action").click();
  const saved = await download(page);
  expect(saved.name).toBe("scan-300dpi.jpg");
  expect(saved.data.subarray(-2000)).toEqual(original.subarray(-2000));
  expect(await imageInfo(page, saved.data)).toEqual({ width: 600, height: 300 });
  await input(page).setInputFiles({ name: "again.jpg", mimeType: "image/jpeg", buffer: saved.data });
  await expect(page.getByText("Now: 300 DPI")).toBeVisible();
  await page.getByLabel("New DPI").fill("0");
  await expect(page.locator("#picture-status")).toHaveText("Enter a whole number from 1 to 2400."); await expect(page.locator("#picture-status")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Download/ })).toHaveCount(0);
});

test("bigger file: reaches the KB asked for, not a byte past a sensible margin, with the same picture", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/increase-image-size");
  const original = await makeImage(page, 300, 200);
  await input(page).setInputFiles({ name: "me.jpg", mimeType: "image/jpeg", buffer: original });
  await page.getByLabel("Make it at least (KB)").fill("100");
  await expect(page.getByText(/does not look any sharper/i)).toBeVisible();
  await page.getByTestId("action").click();
  const saved = await download(page);
  expect(saved.name).toBe("me-100kb.jpg");
  expect(saved.data.length).toBeGreaterThanOrEqual(100 * 1024);
  expect(saved.data.length).toBeLessThan(101 * 1024);
  expect(saved.data.subarray(-1000)).toEqual(original.subarray(-1000));
  expect(await imageInfo(page, saved.data)).toEqual({ width: 300, height: 200 });
  await page.getByLabel("Make it at least (KB)").fill("1");
  await page.getByTestId("action").click();
  await expect(page.getByText(/already/i)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
