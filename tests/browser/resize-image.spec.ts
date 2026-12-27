import { test, expect, type Page } from "@playwright/test";
import { getTool } from "../../packages/tool-registry/src/index";

test.beforeEach(() => test.skip(getTool("resize-image")?.status !== "available", "resize-image not built yet"));

async function jpeg(page: Page, w: number, h: number): Promise<Buffer> {
  const b64 = await page.evaluate(async ([w, h]) => {
    const c = new OffscreenCanvas(w, h); const g = c.getContext("2d")!;
    for (let x = 0; x < w; x += 8) { g.fillStyle = `hsl(${x % 360} 70% 50%)`; g.fillRect(x, 0, 8, h); }
    const u = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.9 })).arrayBuffer());
    let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s);
  }, [w, h]);
  return Buffer.from(b64, "base64");
}
async function downloadDims(page: Page) {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /download/i }).first().click()]);
  const chunks: Buffer[] = []; for await (const c of (await dl.createReadStream())!) chunks.push(c as Buffer);
  const b64 = Buffer.concat(chunks).toString("base64");
  return { name: dl.suggestedFilename(), dims: await page.evaluate(async (b64) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i);
    const b = await createImageBitmap(new Blob([u])); return [b.width, b.height];
  }, b64) };
}

test("a size typed right after the photo fills in its own size replaces it", async ({ page }) => {
  await page.goto("/resize-image");
  const width = page.getByLabel(/width/i).first();
  // The person is already in the box when the photo finishes opening.
  await width.focus();
  await page.locator("input[type=file]").first().setInputFiles({ name: "wide.jpg", mimeType: "image/jpeg", buffer: await jpeg(page, 1200, 900) });
  await expect(width).toHaveValue("1200");
  await page.keyboard.type("600");
  await expect(width).toHaveValue("600");
  await expect(page.getByLabel(/height/i).first()).toHaveValue("450");
});

test("pixels: keeps aspect ratio by default and the download really is that size", async ({ page }) => {
  await page.goto("/resize-image");
  await page.locator("input[type=file]").first().setInputFiles({ name: "wide.jpg", mimeType: "image/jpeg", buffer: await jpeg(page, 1200, 900) });
  await page.getByLabel(/width/i).first().fill("600");
  await expect(page.getByLabel(/height/i).first()).toHaveValue("450");
  await page.getByTestId("action").click();
  const r = await downloadDims(page);
  expect(r.dims).toEqual([600, 450]);
  expect(r.name).toMatch(/wide.*\.jpe?g$/i);
});

test("unlocking the ratio allows any width and height", async ({ page }) => {
  await page.goto("/resize-image");
  await page.locator("input[type=file]").first().setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await jpeg(page, 1200, 900) });
  await page.getByLabel(/keep.*(ratio|proportion)/i).uncheck();
  await page.getByLabel(/width/i).first().fill("500");
  await page.getByLabel(/height/i).first().fill("500");
  await page.getByTestId("action").click();
  expect((await downloadDims(page)).dims).toEqual([500, 500]);
});

test("percent mode", async ({ page }) => {
  await page.goto("/resize-image");
  await page.locator("input[type=file]").first().setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await jpeg(page, 1000, 800) });
  await page.getByLabel(/percent|%/i).first().check().catch(() => page.getByRole("radio", { name: /percent/i }).check());
  await page.getByLabel(/percent|scale/i).last().fill("25");
  await page.getByTestId("action").click();
  expect((await downloadDims(page)).dims).toEqual([250, 200]);
});

test("centimetres at a chosen DPI (forms often ask for 3.5 × 4.5 cm at 300 DPI)", async ({ page }) => {
  await page.goto("/resize-image");
  await page.locator("input[type=file]").first().setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await jpeg(page, 1200, 1600) });
  await page.getByRole("radio", { name: /cm|centimet/i }).check();
  await page.getByLabel(/keep.*(ratio|proportion)/i).uncheck();
  await page.getByLabel(/width/i).first().fill("3.5");
  await page.getByLabel(/height/i).first().fill("4.5");
  await page.getByLabel(/dpi/i).fill("300");
  await page.getByTestId("action").click();
  expect((await downloadDims(page)).dims).toEqual([413, 531]);
});

test("rejects silly sizes with a plain message", async ({ page }) => {
  await page.goto("/resize-image");
  await page.locator("input[type=file]").first().setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await jpeg(page, 400, 300) });
  // Wait until the photo is open (its size fills the boxes), as a person would.
  await expect(page.getByLabel(/width/i).first()).toHaveValue("400");
  await page.getByLabel(/width/i).first().fill("0");
  await expect(page.getByText(/between 1 and|at least 1/i).first()).toBeVisible();
});

/** Holds the image worker back for a moment, so typing surely happens while photos open. */
async function slowWorker(page: Page) {
  await page.route(/compress-image[^/]*\.js$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
}

test("a size typed while the photos are still opening is kept and checked", async ({ page }) => {
  await slowWorker(page);
  await page.goto("/resize-image");
  const photos = [];
  for (let i = 0; i < 2; i++) photos.push({ name: `p${i}.jpg`, mimeType: "image/jpeg", buffer: await jpeg(page, 1200, 800) });
  await page.locator("input[type=file]").first().setInputFiles(photos);
  await expect(page.getByText(/opening images/i)).toBeVisible();
  await page.getByLabel(/width/i).first().fill("0");
  await expect(page.getByText(/between 1 and|at least 1/i).first()).toBeVisible();
  await expect(page.getByLabel(/width/i).first()).toHaveValue("0");
  await page.getByLabel(/width/i).first().fill("600");
  await expect(page.getByLabel(/height/i).first()).toHaveValue("400");
  await page.getByTestId("action").click();
  expect((await downloadDims(page)).dims).toEqual([600, 400]);
});

test("a width typed while a photo is opening is used for it", async ({ page }) => {
  await slowWorker(page);
  await page.goto("/resize-image");
  await page.locator("input[type=file]").first().setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await jpeg(page, 1200, 800) });
  await expect(page.getByText(/opening images/i)).toBeVisible();
  await page.getByLabel(/width/i).first().fill("300");
  await expect(page.getByText(/opening images/i)).toBeHidden();
  await expect(page.getByLabel(/width/i).first()).toHaveValue("300");
  await expect(page.getByLabel(/height/i).first()).toHaveValue("200");
  await page.getByTestId("action").click();
  expect((await downloadDims(page)).dims).toEqual([300, 200]);
});
