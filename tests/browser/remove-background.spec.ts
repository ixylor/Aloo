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
  await page.getByTestId("action").click();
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
  await page.getByTestId("action").click();
  await finished(page);
  let read = (await pixels(page, (await download(page)).data, [[300, 200]])).read;
  expect(read[0][3]).toBe(0);

  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByTestId("action").click();
  await finished(page);
  read = (await pixels(page, (await download(page)).data, [[300, 200]])).read;
  expect(read[0][3]).toBe(255);

  await page.getByRole("button", { name: "Redo" }).click();
  await page.getByTestId("action").click();
  await finished(page);
  read = (await pixels(page, (await download(page)).data, [[300, 200]])).read;
  expect(read[0][3]).toBe(0);
});

test("a white background gives a JPG with white corners", async ({ page }) => {
  await open(page);
  await page.getByLabel(/white \(jpg\)/i).check();
  await page.getByTestId("action").click();
  await finished(page);
  const out = await download(page);
  expect(out.name).toBe("ball-new-background.jpg");
  expect([...out.data.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  const { read } = await pixels(page, out.data, [[0, 0], [300, 200]]);
  for (const channel of read[0].slice(0, 3)) expect(channel).toBeGreaterThan(245);
  expect(read[1][0]).toBeGreaterThan(180);
  expect(read[1][1]).toBeLessThan(80);
});

test("grow and shrink are undoable; the automatic option is offered but not chosen", async ({ page }) => {
  await open(page);
  await expect(page.getByLabel(/automatic for people/i)).toBeEnabled();
  await expect(page.getByLabel(/automatic for people/i)).not.toBeChecked();
  await expect(page.getByLabel(/plain background/i)).toBeChecked();
  await expect(page.getByLabel(/smooth edges/i)).toBeChecked();
  await expect(page.getByText(/works best when the background is one plain colour/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await page.getByRole("button", { name: /shrink selection/i }).click();
  await page.getByTestId("action").click();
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

test("each checkbox sits right next to its words, on narrow and wide screens", async ({ page }) => {
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    for (const id of ["bg-smooth", "bg-before"]) {
      const gap = await page.evaluate((id) => {
        const box = document.getElementById(id)!;
        const label = box.closest("label")!;
        const text = [...label.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())!;
        const range = document.createRange();
        range.selectNodeContents(text);
        const words = [...range.getClientRects()].find((rect) => rect.width > 0)!;
        const input = box.getBoundingClientRect();
        return { side: words.left - input.right, middle: Math.abs((words.top + words.bottom) / 2 - (input.top + input.bottom) / 2), input: input.width };
      }, id);
      expect(gap.side, `${id} at ${width}px`).toBeGreaterThanOrEqual(0);
      expect(gap.side, `${id} at ${width}px`).toBeLessThanOrEqual(16);
      expect(gap.middle, `${id} at ${width}px`).toBeLessThanOrEqual(8);
      expect(gap.input, `${id} at ${width}px`).toBeLessThanOrEqual(32);
    }
  }
});

test("automatic for people: says what it downloads, loads nothing until asked, and falls back when it cannot download", async ({ page }) => {
  const modelRequests: string[] = [];
  page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/models/")) modelRequests.push(request.url()); });
  await page.route("**/models/**", (route) => route.abort("internetdisconnected"));
  await open(page);
  await page.getByLabel(/automatic for people/i).check();
  await expect(page.getByText(/this downloads \d+ MB once, then works offline/i)).toBeVisible();
  await expect(page.getByLabel(/tolerance/i)).toBeDisabled();
  const find = page.getByRole("button", { name: "Find the person" });
  await expect(find).toBeEnabled();
  await page.waitForTimeout(300);
  expect(modelRequests).toEqual([]);

  await find.click();
  await expect(page.locator("#bg-status")).toContainText(/could not download the person finder.*plain background instead/i, { timeout: 20000 });
  expect(modelRequests.length).toBeGreaterThan(0);
  await expect(page.getByLabel(/plain background/i)).toBeChecked();
  await page.getByTestId("action").click();
  await finished(page);
  const { read } = await pixels(page, (await download(page)).data, [[0, 0], [300, 200]]);
  expect(read[0][3]).toBe(0);
  expect(read[1][3]).toBe(255);
});

/** A drawn person (head, hair, face, neck and shoulders) in front of a busy, out-of-focus wall. */
async function personPhoto(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(async () => {
    const w = 640, h = 800;
    const c = new OffscreenCanvas(w, h); const g = c.getContext("2d")!;
    // Textured wall, softly out of focus.
    const wall = new OffscreenCanvas(w, h); const t = wall.getContext("2d")!;
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    t.fillStyle = "#7d8f6a"; t.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { t.fillStyle = `hsl(${80 + rnd() * 60} ${20 + rnd() * 30}% ${30 + rnd() * 40}%)`; t.beginPath(); t.arc(rnd() * w, rnd() * h, 6 + rnd() * 30, 0, 7); t.fill(); }
    g.filter = "blur(6px)"; g.drawImage(wall, 0, 0); g.filter = "none";
    const cx = w / 2;
    // Shoulders and shirt.
    let grad = g.createLinearGradient(0, h * 0.55, 0, h); grad.addColorStop(0, "#2d4f8f"); grad.addColorStop(1, "#1b2f57");
    g.fillStyle = grad; g.beginPath(); g.moveTo(w * 0.08, h); g.bezierCurveTo(w * 0.1, h * 0.66, w * 0.3, h * 0.6, cx, h * 0.6); g.bezierCurveTo(w * 0.7, h * 0.6, w * 0.9, h * 0.66, w * 0.92, h); g.fill();
    // Neck.
    g.fillStyle = "#b9805c"; g.fillRect(cx - 45, h * 0.45, 90, h * 0.17);
    g.fillStyle = "#e6e6e6"; g.beginPath(); g.moveTo(cx - 60, h * 0.6); g.lineTo(cx, h * 0.7); g.lineTo(cx + 60, h * 0.6); g.fill();
    // Head.
    grad = g.createRadialGradient(cx - 25, h * 0.3, 10, cx, h * 0.33, 130); grad.addColorStop(0, "#e2a982"); grad.addColorStop(1, "#a86d4a");
    g.fillStyle = grad; g.beginPath(); g.ellipse(cx, h * 0.33, 92, 120, 0, 0, 7); g.fill();
    // Ears.
    g.fillStyle = "#b67a55"; g.beginPath(); g.ellipse(cx - 92, h * 0.34, 14, 26, 0, 0, 7); g.ellipse(cx + 92, h * 0.34, 14, 26, 0, 0, 7); g.fill();
    // Hair.
    g.fillStyle = "#24170f"; g.beginPath(); g.ellipse(cx, h * 0.25, 100, 70, 0, Math.PI, 0); g.fill(); g.fillRect(cx - 100, h * 0.25 - 2, 200, 20);
    // Eyes, brows, nose, mouth.
    for (const s of [-1, 1]) {
      g.fillStyle = "#fff"; g.beginPath(); g.ellipse(cx + s * 36, h * 0.32, 16, 8, 0, 0, 7); g.fill();
      g.fillStyle = "#3b2414"; g.beginPath(); g.arc(cx + s * 36, h * 0.32, 6, 0, 7); g.fill();
      g.strokeStyle = "#2a1a10"; g.lineWidth = 6; g.beginPath(); g.moveTo(cx + s * 18, h * 0.295); g.lineTo(cx + s * 54, h * 0.29); g.stroke();
    }
    g.strokeStyle = "#8f5a3c"; g.lineWidth = 4; g.beginPath(); g.moveTo(cx, h * 0.33); g.lineTo(cx - 8, h * 0.38); g.lineTo(cx + 6, h * 0.385); g.stroke();
    g.fillStyle = "#a2473f"; g.beginPath(); g.ellipse(cx, h * 0.42, 26, 7, 0, 0, 7); g.fill();
    const u = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
    let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s);
  });
  return Buffer.from(b64, "base64");
}

test("automatic for people: the real model keeps the person and removes the wall (slow)", async ({ page }, info) => {
  test.slow();
  test.setTimeout(240000);
  await page.goto("/remove-background");
  await page.locator("input[type=file]").first().setInputFiles({ name: "person.png", mimeType: "image/png", buffer: await personPhoto(page) });
  await page.getByTestId("action").click();
  await finished(page);
  await page.getByLabel(/automatic for people/i).check();
  const started = Date.now();
  await page.getByRole("button", { name: "Find the person" }).click();
  await expect(page.locator("#bg-engine")).toBeVisible({ timeout: 200000 });
  await page.getByTestId("action").click();
  await expect(page.locator("#bg-result[data-state=done]:not([aria-busy])")).toBeVisible({ timeout: 60000 });
  console.log(`[${info.project.name}] ${await page.locator("#bg-engine").textContent()} · first run with download ${((Date.now() - started) / 1000).toFixed(1)} s`);
  await expect(page.getByText(/this downloads \d+ MB once/i)).toBeHidden();
  const out = await download(page);
  await info.attach("cut-out", { body: out.data, contentType: "image/png" });
  const { read } = await pixels(page, out.data, [[2, 2], [637, 2], [2, 797], [637, 797], [320, 264], [320, 700]]);
  for (const corner of read.slice(0, 4)) expect(corner[3]).toBeLessThan(20);
  expect(read[4][3]).toBeGreaterThan(235);
  expect(read[5][3]).toBeGreaterThan(235);

  // Brushes still work on top of the automatic result.
  await page.getByLabel("Brush", { exact: true }).selectOption("erase");
  await page.getByLabel(/brush size/i).fill("120");
  const box = (await page.locator("#bg-canvas").boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height * 0.3];
  await page.mouse.move(x - 5, y);
  await page.mouse.down();
  await page.mouse.move(x + 5, y, { steps: 3 });
  await page.mouse.up();
  await page.getByTestId("action").click();
  await finished(page);
  const erased = (await pixels(page, (await download(page)).data, [[320, 240]])).read;
  expect(erased[0][3]).toBe(0);

  // A second run reuses the downloaded files.
  await page.reload();
  await page.locator("input[type=file]").first().setInputFiles({ name: "person.png", mimeType: "image/png", buffer: await personPhoto(page) });
  await page.getByTestId("action").click();
  await finished(page);
  await page.getByLabel(/automatic for people/i).check();
  await expect(page.getByText(/this downloads \d+ MB once/i)).toBeHidden();
  const again = Date.now();
  await page.getByRole("button", { name: "Find the person" }).click();
  await expect(page.locator("#bg-engine")).toBeVisible({ timeout: 120000 });
  console.log(`[${info.project.name}] ${await page.locator("#bg-engine").textContent()} · from this device ${((Date.now() - again) / 1000).toFixed(1)} s`);
});
