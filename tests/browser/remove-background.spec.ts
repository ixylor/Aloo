import { test, expect, type Page } from "@playwright/test";
import { getTool } from "../../packages/tool-registry/src/index";
import { download } from "./helpers";

test.beforeEach(() => test.skip(getTool("remove-background")?.status !== "available", "remove-background not built yet"));

/** A red circle on a light grey background. */
async function circlePhoto(page: Page, w = 600, h = 400): Promise<Buffer> {
  const b64 = await page.evaluate(async ([w, h]) => {
    const c = new OffscreenCanvas(w, h); const g = c.getContext("2d")!;
    g.fillStyle = "#dcdcdc"; g.fillRect(0, 0, w, h);
    g.fillStyle = "#d22a2a"; g.beginPath(); g.arc(w / 2, h / 2, h * 0.3, 0, 7); g.fill();
    const u = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
    let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s);
  }, [w, h]);
  return Buffer.from(b64, "base64");
}

/** RGBA of the given pixels of an image file, plus its size. */
async function pixels(page: Page, data: Buffer, points: [number, number][]) {
  return page.evaluate(async ([b64, points]) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i);
    const bitmap = await createImageBitmap(new Blob([u]), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    const c = new OffscreenCanvas(bitmap.width, bitmap.height); const g = c.getContext("2d")!;
    g.drawImage(bitmap, 0, 0);
    const read = points.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data]);
    return { width: bitmap.width, height: bitmap.height, read };
  }, [data.toString("base64"), points] as const);
}

async function finished(page: Page) {
  await expect(page.locator("#bg-result[data-state=done]:not([aria-busy])")).toBeVisible({ timeout: 20000 });
}

async function open(page: Page) {
  await page.goto("/remove-background");
  await page.locator("input[type=file]").first().setInputFiles({ name: "ball.png", mimeType: "image/png", buffer: await circlePhoto(page) });
  await finished(page);
}

test("plain background: a transparent PNG with the subject kept", async ({ page }) => {
  await open(page);
  const out = await download(page);
  expect(out.name).toBe("ball-no-background.png");
  const { width, height, read } = await pixels(page, out.data, [[0, 0], [599, 399], [300, 200], [300, 100]]);
  expect([width, height]).toEqual([600, 400]);
  expect(read[0][3]).toBe(0);
  expect(read[1][3]).toBe(0);
  expect(read[2][3]).toBe(255);
  expect(read[2][0]).toBeGreaterThan(180);
  expect(read[2][1]).toBeLessThan(80);
  expect(read[3][3]).toBe(255);
  await expect(page.getByRole("img", { name: /preview/i })).toBeVisible();
});

test("the erase brush removes more, and undo brings it back", async ({ page }) => {
  await open(page);
  await page.getByLabel("Brush", { exact: true }).selectOption("erase");
  await page.getByLabel(/brush size/i).fill("120");
  const box = (await page.locator("#bg-canvas").boundingBox())!;
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(cx - 10, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 10, cy, { steps: 4 });
  await page.mouse.up();
  await finished(page);
  let read = (await pixels(page, (await download(page)).data, [[300, 200]])).read;
  expect(read[0][3]).toBe(0);

  await page.getByRole("button", { name: "Undo" }).click();
  await finished(page);
  read = (await pixels(page, (await download(page)).data, [[300, 200]])).read;
  expect(read[0][3]).toBe(255);

  await page.getByRole("button", { name: "Redo" }).click();
  await finished(page);
  read = (await pixels(page, (await download(page)).data, [[300, 200]])).read;
  expect(read[0][3]).toBe(0);
});

test("a white background gives a JPG with white corners", async ({ page }) => {
  await open(page);
  await page.getByLabel(/white \(jpg\)/i).check();
  await finished(page);
  const out = await download(page);
  expect(out.name).toBe("ball-new-background.jpg");
  expect([...out.data.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  const { read } = await pixels(page, out.data, [[0, 0], [300, 200]]);
  for (const channel of read[0].slice(0, 3)) expect(channel).toBeGreaterThan(245);
  expect(read[1][0]).toBeGreaterThan(180);
  expect(read[1][1]).toBeLessThan(80);
});

test("grow and shrink are undoable; the automatic option is shown as coming next", async ({ page }) => {
  await open(page);
  await expect(page.getByLabel(/automatic for people/i)).toBeDisabled();
  await expect(page.getByLabel(/plain background/i)).toBeChecked();
  await expect(page.getByLabel(/smooth edges/i)).toBeChecked();
  await expect(page.getByText(/works best when the background is one plain colour/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await page.getByRole("button", { name: /shrink selection/i }).click();
  await finished(page);
  await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();
});

test("a busy photo with no plain background says so instead of guessing", async ({ page }) => {
  await page.goto("/remove-background");
  const b64 = await page.evaluate(async () => {
    const c = new OffscreenCanvas(300, 200); const g = c.getContext("2d")!;
    for (let x = 0; x < 300; x += 6) for (let y = 0; y < 200; y += 6) {
      g.fillStyle = `hsl(${(x * 7 + y * 13) % 360} 80% ${30 + (x + y) % 50}%)`; g.fillRect(x, y, 6, 6);
    }
    const u = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
    let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s);
  });
  await page.locator("input[type=file]").first().setInputFiles({ name: "busy.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") });
  await expect(page.getByText(/could not find one plain colour/i)).toBeVisible({ timeout: 20000 });
});
