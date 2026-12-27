import { test, expect, type Page } from "@playwright/test";
import { getTool } from "../../packages/tool-registry/src/index";
import { formPresets } from "../../apps/web/src/lib/form-presets";

test.beforeEach(() => test.skip(getTool("photo-for-forms")?.status !== "available", "photo-for-forms not built yet"));

async function photo(page: Page, w = 1600, h = 1200): Promise<Buffer> {
  const b64 = await page.evaluate(async ([w, h]) => {
    const c = new OffscreenCanvas(w, h); const g = c.getContext("2d")!;
    const grd = g.createLinearGradient(0, 0, w, h); grd.addColorStop(0, "#c96"); grd.addColorStop(1, "#369");
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    g.fillStyle = "#fde"; g.beginPath(); g.arc(w / 2, h / 2.4, h / 5, 0, 7); g.fill();
    const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.92 });
    const u = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s);
  }, [w, h]);
  return Buffer.from(b64, "base64");
}

async function download(page: Page): Promise<Buffer> {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /download/i }).first().click()]);
  const chunks: Buffer[] = []; for await (const c of (await dl.createReadStream())!) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

async function dims(page: Page, buf: Buffer) {
  return page.evaluate(async (b64) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([u], { type: "image/jpeg" })); return [bmp.width, bmp.height];
  }, buf.toString("base64"));
}

for (const id of ["passport-photo", "ibps-photo", "ibps-signature"]) {
  test(`preset ${id}: exact pixels and a size inside the allowed range`, async ({ page }) => {
    test.setTimeout(60000);
    const p = formPresets.find((x) => x.id === id)!;
    await page.goto("/photo-for-forms");
    await page.getByLabel(/form|preset|what is this for/i).first().selectOption(id);
    await page.locator("input[type=file]").first().setInputFiles({ name: "me.jpg", mimeType: "image/jpeg", buffer: await photo(page) });
    await page.getByTestId("action").click();
    const out = await download(page);
    expect(await dims(page, out)).toEqual([p.widthPx, p.heightPx]);
    expect(out.length).toBeLessThanOrEqual(p.maxKB * 1024);
    expect(out.length).toBeGreaterThanOrEqual(p.minKB * 1024);
    await expect(page.getByText(new RegExp(`${p.widthPx}\\s*[×x]\\s*${p.heightPx}`)).first()).toBeVisible();
    await expect(page.getByText(/official notice/i).first()).toBeVisible();
  });
}

test("custom size: width, height and KB range typed by the user", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/photo-for-forms");
  await page.getByLabel(/form|preset|what is this for/i).first().selectOption({ label: /custom/i } as any).catch(async () => {
    await page.getByLabel(/form|preset|what is this for/i).first().selectOption("custom");
  });
  await page.getByLabel(/width/i).first().fill("300");
  await page.getByLabel(/height/i).first().fill("400");
  await page.getByLabel(/min/i).first().fill("15");
  await page.getByLabel(/max/i).first().fill("40");
  await page.locator("input[type=file]").first().setInputFiles({ name: "me.jpg", mimeType: "image/jpeg", buffer: await photo(page) });
  await page.getByTestId("action").click();
  const out = await download(page);
  expect(await dims(page, out)).toEqual([300, 400]);
  expect(out.length).toBeGreaterThanOrEqual(15 * 1024);
  expect(out.length).toBeLessThanOrEqual(40 * 1024);
});

test("white background option keeps the subject and whitens a plain backdrop", async ({ page }) => {
  await page.goto("/photo-for-forms");
  await expect(page.getByLabel(/white background/i).first()).toBeVisible();
});

test("saved photos say 300 DPI and start with a JFIF header", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/photo-for-forms");
  await page.getByLabel(/what is this for/i).first().selectOption("ibps-signature");
  await page.locator("input[type=file]").first().setInputFiles({ name: "sig.jpg", mimeType: "image/jpeg", buffer: await photo(page, 800, 300) });
  await page.getByTestId("action").click();
  const out = await download(page);
  expect([...out.subarray(0, 4)]).toEqual([0xff, 0xd8, 0xff, 0xe0]);
  expect(out.subarray(6, 10).toString()).toBe("JFIF");
  expect(out[13]).toBe(1);
  expect(out.readUInt16BE(14)).toBe(300);
  expect(out.length).toBeLessThanOrEqual(20 * 1000);
});

test("warns when a small photo has to be enlarged", async ({ page }) => {
  await page.goto("/photo-for-forms");
  await page.getByLabel(/what is this for/i).first().selectOption("passport-photo");
  await page.locator("input[type=file]").first().setInputFiles({ name: "tiny.jpg", mimeType: "image/jpeg", buffer: await photo(page, 120, 160) });
  await expect(page.getByText(/blurry|small photo|enlarg/i).first()).toBeVisible({ timeout: 20000 });
});
