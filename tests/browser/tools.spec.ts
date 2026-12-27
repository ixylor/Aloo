import { test, expect, type Page } from "@playwright/test";
import { origin } from "../../playwright.config";
import { getTool } from "../../packages/tool-registry/src/index";

// One tool per round: a tool's tests run once it is marked available.
const needs = (id: string) => test.skip(getTool(id)?.status !== "available", `${id} not built yet`);

const file = (name: string, data: string | Buffer, mimeType = "application/octet-stream") =>
  ({ name, mimeType, buffer: Buffer.isBuffer(data) ? data : Buffer.from(data) });

function trackUploads(page: Page) {
  const bad: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET" || !r.url().startsWith(origin)) bad.push(`${r.method()} ${r.url()}`);
  });
  return bad;
}

test("checksum: CRC32 (C/WASM) and SHA-256 of a file", async ({ page }) => {
  needs("checksum");
  const bad = trackUploads(page);
  await page.goto("/checksum");
  await page.locator("input[type=file]").first().setInputFiles(file("check.txt", "123456789"));
  await expect(page.getByText("cbf43926", { exact: false })).toBeVisible();
  await expect(page.getByText("15e2b0d3c33891ebb0f1ef609ec419420c20e320ce94c65fbc8c3312448eb225")).toBeVisible();
  expect(bad).toEqual([]);
});

test("checksum: verify against an expected value", async ({ page }) => {
  needs("checksum");
  await page.goto("/checksum");
  await page.locator("input[type=file]").first().setInputFiles(file("check.txt", "123456789"));
  await page.getByLabel(/expected|compare with|paste/i).fill("15E2B0D3C33891EBB0F1EF609EC419420C20E320CE94C65FBC8C3312448EB225");
  await expect(page.getByText(/match/i).first()).toBeVisible();
});

test("file type detector: finds the real type and flags a wrong extension", async ({ page }) => {
  needs("file-type-detector");
  await page.goto("/file-type-detector");
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  await page.locator("input[type=file]").first().setInputFiles(file("holiday.jpg", png, "image/jpeg"));
  await expect(page.getByText(/PNG/).first()).toBeVisible();
  await expect(page.getByText(/does(n't| not) match|mismatch|wrong extension/i).first()).toBeVisible();
});

test("compare files: identical vs different", async ({ page }) => {
  needs("compare-files");
  await page.goto("/compare-files");
  const inputs = page.locator("input[type=file]");
  await inputs.nth(0).setInputFiles(file("a.bin", "hello world"));
  await inputs.nth(1).setInputFiles(file("b.bin", "hello world"));
  await expect(page.getByText(/identical|same/i).first()).toBeVisible();
  await inputs.nth(1).setInputFiles(file("b.bin", "hello wOrld"));
  await expect(page.getByText(/differ/i).first()).toBeVisible();
});

async function makeJpeg(page: Page, w = 2400, h = 1600): Promise<Buffer> {
  const b64 = await page.evaluate(async ([w, h]) => {
    const c = new OffscreenCanvas(w, h); const g = c.getContext("2d")!;
    const img = g.createImageData(w, h);
    for (let i = 0; i < img.data.length; i += 4) {
      const x = (i / 4) % w, y = Math.floor(i / 4 / w);
      img.data[i] = (x * 7 + y) & 255; img.data[i + 1] = (Math.random() * 255) | 0; img.data[i + 2] = (y * 3) & 255; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.95 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = ""; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }, [w, h]);
  return Buffer.from(b64, "base64");
}

async function downloadSize(page: Page): Promise<number> {
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: /download/i }).or(page.getByRole("button", { name: /download/i })).first().click(),
  ]);
  const stream = await dl.createReadStream();
  let n = 0; for await (const chunk of stream!) n += (chunk as Buffer).length;
  return n;
}

test("compress image to a target size (e.g. under 50 KB) without uploading", async ({ page }) => {
  needs("compress-image");
  test.setTimeout(60000);
  const bad = trackUploads(page);
  await page.goto("/compress-image");
  const jpg = await makeJpeg(page);
  expect(jpg.length).toBeGreaterThan(300 * 1024);
  await page.getByLabel(/target size|max(imum)? size|under/i).fill("50 KB");
  await page.locator("input[type=file]").first().setInputFiles(file("photo.jpg", jpg, "image/jpeg"));
  await page.getByTestId("action").click();
  await expect(page.getByText(/KB/).first()).toBeVisible();
  const size = await downloadSize(page);
  expect(size).toBeLessThanOrEqual(50 * 1024);
  expect(size).toBeGreaterThan(10 * 1024);
  expect(bad).toEqual([]);
});

test("resize image to exact pixels", async ({ page }) => {
  needs("resize-image");
  test.setTimeout(60000);
  await page.goto("/resize-image");
  const jpg = await makeJpeg(page, 1200, 900);
  await page.locator("input[type=file]").first().setInputFiles(file("photo.jpg", jpg, "image/jpeg"));
  await page.getByLabel(/width/i).first().fill("600");
  await expect(page.getByLabel(/height/i).first()).toHaveValue("450"); // keeps aspect ratio by default
  await expect(page.getByText(/600\s*[×x]\s*450/).first()).toBeVisible();
});

test("word counter updates live", async ({ page }) => {
  needs("word-counter");
  await page.goto("/word-counter");
  await page.getByRole("textbox").first().fill("Hello world. This is Alloo!");
  await expect(page.getByText(/\b5\b/).first()).toBeVisible();
});

test("encrypt then decrypt a file round-trips", async ({ page }) => {
  needs("encrypt-file");
  await page.goto("/encrypt-file");
  await page.locator("input[type=file]").first().setInputFiles(file("note.txt", "top secret"));
  await page.getByLabel(/^password/i).first().fill("pa55word!");
  const confirm = page.getByLabel(/confirm|repeat/i);
  if (await confirm.count()) await confirm.first().fill("pa55word!");
  await page.getByRole("button", { name: /encrypt/i }).click();
  const [dl] = await Promise.all([page.waitForEvent("download"),
    page.getByRole("link", { name: /download/i }).or(page.getByRole("button", { name: /download/i })).first().click()]);
  const path = await dl.path();
  await page.goto("/decrypt-file");
  await page.locator("input[type=file]").first().setInputFiles(path!);
  await page.getByLabel(/password/i).first().fill("pa55word!");
  await page.getByRole("button", { name: /decrypt/i }).click();
  const [dl2] = await Promise.all([page.waitForEvent("download"),
    page.getByRole("link", { name: /download/i }).or(page.getByRole("button", { name: /download/i })).first().click()]);
  const stream = await dl2.createReadStream(); let s = "";
  for await (const c of stream!) s += c.toString();
  expect(s).toBe("top secret");
});

test("QR code generator renders a code for typed text", async ({ page }) => {
  needs("qr-code-generator");
  await page.goto("/qr-code-generator");
  await page.getByRole("textbox").first().fill("https://example.com");
  await expect(page.locator("canvas, svg[aria-label*='QR' i], img[alt*='QR' i]").first()).toBeVisible();
});
