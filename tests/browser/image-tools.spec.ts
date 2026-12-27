import { test, expect } from "@playwright/test";
import { getTool } from "../../packages/tool-registry/src/index";
import { makeImage, download, imageInfo, withExif } from "./helpers";

const needs = (id: string) => test.skip(getTool(id)?.status !== "available", `${id} not built yet`);

test.describe("crop-image", () => {
  test.beforeEach(() => needs("crop-image"));
  test("square preset crops to a centred square", async ({ page }) => {
    await page.goto("/crop-image");
    await page.locator("input[type=file]").first().setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await makeImage(page, 1200, 800) });
    await page.getByRole("button", { name: /square|1\s*:\s*1/i }).click();
    await page.getByTestId("action").click();
    expect(await imageInfo(page, (await download(page)).data)).toEqual({ width: 800, height: 800 });
  });
  test("exact crop box via number inputs", async ({ page }) => {
    await page.goto("/crop-image");
    await page.locator("input[type=file]").first().setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await makeImage(page, 1200, 800) });
    await page.getByRole("button", { name: /free/i }).click();
    await page.getByLabel(/^x\b|^left\b/i).first().fill("100");
    await page.getByLabel(/^y\b|^top\b/i).first().fill("50");
    await page.getByLabel(/width/i).first().fill("300");
    await page.getByLabel(/height/i).first().fill("200");
    await page.getByTestId("action").click();
    expect(await imageInfo(page, (await download(page)).data)).toEqual({ width: 300, height: 200 });
  });
  test("typing a size in ratio mode is not rewritten mid-typing; arrows change it", async ({ page }) => {
    await page.goto("/crop-image");
    await page.locator("input[type=file]").first().setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await makeImage(page, 1920, 1080) });
    await page.getByRole("button", { name: /16\s*:\s*9/ }).click();
    const width = page.getByLabel(/width/i).first(), height = page.getByLabel(/height/i).first();
    await width.click(); await width.fill(""); await width.pressSequentially("1200");
    await expect(width).toHaveValue("1200");
    await width.blur();
    await expect(width).toHaveValue("1200");
    await expect(height).toHaveValue("675");
    await width.focus(); await page.keyboard.press("ArrowUp"); await width.blur();
    await expect(width).not.toHaveValue("1200");
  });
  test("crop box moves with the keyboard", async ({ page }) => {
    await page.goto("/crop-image");
    await page.locator("input[type=file]").first().setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await makeImage(page, 1200, 800) });
    const box = page.getByRole("slider", { name: /crop/i }).or(page.getByLabel(/crop area/i)).first();
    await box.focus(); await page.keyboard.press("ArrowRight");
    await expect(page.getByLabel(/^x\b|^left\b/i).first()).not.toHaveValue("0");
  });
});

test.describe("convert-image", () => {
  test.beforeEach(() => needs("convert-image"));
  for (const [fmt, magic] of [["png", [0x89, 0x50]], ["webp", [0x52, 0x49]], ["jpg", [0xff, 0xd8]]] as const) {
    test(`converts to ${fmt}`, async ({ page }) => {
      await page.goto("/convert-image");
      const src = fmt === "png" ? await makeImage(page, 300, 200, "image/webp") : await makeImage(page, 300, 200, "image/png");
      await page.locator("input[type=file]").first().setInputFiles({ name: "pic.any", mimeType: "image/png", buffer: src });
      await page.getByLabel(/convert to|save as|format/i).first().selectOption(fmt);
      await page.getByTestId("action").click();
      const out = await download(page);
      expect([...out.data.subarray(0, 2)]).toEqual([...magic]);
      expect(out.name).toMatch(new RegExp(`\\.${fmt === "jpg" ? "jpe?g" : fmt}$`));
      expect(await imageInfo(page, out.data)).toEqual({ width: 300, height: 200 });
    });
  }
  test("only offers formats this browser can actually save", async ({ page }) => {
    await page.goto("/convert-image");
    const options = await page.getByLabel(/convert to|save as|format/i).first().locator("option").allTextContents();
    expect(options.join(" ")).toMatch(/JPG/i);
    expect(options.join(" ")).toMatch(/PNG/i);
  });
  test("transparent PNG to JPG gets a white background, not black", async ({ page }) => {
    await page.goto("/convert-image");
    const png = Buffer.from(await page.evaluate(async () => {
      const c = new OffscreenCanvas(10, 10); c.getContext("2d"); // fully transparent
      const u = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
      let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s);
    }), "base64");
    await page.locator("input[type=file]").first().setInputFiles({ name: "t.png", mimeType: "image/png", buffer: png });
    await page.getByLabel(/convert to|save as|format/i).first().selectOption("jpg");
    await page.getByTestId("action").click();
    const out = await download(page);
    const px = await page.evaluate(async (b64) => {
      const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i);
      const b = await createImageBitmap(new Blob([u])); const c = new OffscreenCanvas(b.width, b.height); const g = c.getContext("2d")!;
      g.drawImage(b, 0, 0); return Array.from(g.getImageData(5, 5, 1, 1).data);
    }, out.data.toString("base64"));
    expect(px[0]).toBeGreaterThan(240);
  });
  test("says in plain words when the new file is larger than the original", async ({ page }) => {
    await page.goto("/convert-image");
    const jpg = await makeImage(page, 300, 200);
    await page.locator("input[type=file]").first().setInputFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: jpg });
    await page.getByLabel(/convert to|save as|format/i).first().selectOption("png");
    await page.getByTestId("action").click();
    await expect(page.getByText(/Larger than the original \(.+ → .+\)\. PNG keeps every detail, so it is often bigger\./)).toBeVisible();
  });
  test("marks the option that matches the original format", async ({ page }) => {
    await page.goto("/convert-image");
    const png = await makeImage(page, 40, 30, "image/png");
    await page.locator("input[type=file]").first().setInputFiles({ name: "p.png", mimeType: "image/png", buffer: png });
    const select = page.getByLabel(/convert to|save as|format/i).first();
    await expect(select.locator("option[value=png]")).toHaveText(/PNG \(same format, saves again\)/);
    await expect(select.locator("option[value=jpg]")).toHaveText(/^JPG$/);
  });
  test("shows a homepage hand-off error while formats are still being checked", async ({ page }) => {
    await page.addInitScript(() => {
      IDBFactory.prototype.open = () => { throw new Error("blocked"); };
      OffscreenCanvas.prototype.convertToBlob = () => new Promise<Blob>(() => {});
    });
    await page.goto("/convert-image");
    await expect(page.getByLabel(/convert to|save as|format/i).first()).toBeDisabled();
    await expect(page.getByText(/Could not check for a file from the homepage/)).toBeVisible();
  });
});

test.describe("remove-exif", () => {
  test.beforeEach(() => needs("remove-exif"));
  test("removes location/camera data without re-compressing the photo", async ({ page }) => {
    await page.goto("/remove-exif");
    const clean = await makeImage(page, 400, 300);
    const dirty = withExif(clean);
    await page.locator("input[type=file]").first().setInputFiles({ name: "holiday.jpg", mimeType: "image/jpeg", buffer: dirty });
    await page.getByTestId("action").click();
    await expect(page.getByText(/location|gps|camera/i).first()).toBeVisible(); // tells the user what it found
    const out = (await download(page)).data;
    expect(out.includes(Buffer.from("Exif\0\0"))).toBe(false);
    expect(out.includes(Buffer.from("GPS 28.6139N"))).toBe(false);
    // lossless: the compressed image data (from start-of-scan to the end) is byte-identical
    const sos = (b: Buffer) => b.subarray(b.indexOf(Buffer.from([0xff, 0xda])));
    expect(sos(out).equals(sos(clean))).toBe(true);
  });
  test("PNG text chunks are removed", async ({ page }) => {
    await page.goto("/remove-exif");
    const png = await makeImage(page, 50, 50, "image/png");
    const text = Buffer.from("Comment\0secret-location");
    const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
    const crc = (b: Buffer) => { let c = -1; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
    const type = Buffer.from("tEXt"); const len = Buffer.alloc(4); len.writeUInt32BE(text.length); const crcB = Buffer.alloc(4); crcB.writeUInt32BE(crc(Buffer.concat([type, text])));
    const withText = Buffer.concat([png.subarray(0, 33), len, type, text, crcB, png.subarray(33)]);
    await page.locator("input[type=file]").first().setInputFiles({ name: "p.png", mimeType: "image/png", buffer: withText });
    await page.getByTestId("action").click();
    const out = (await download(page)).data;
    expect(out.includes(Buffer.from("secret-location"))).toBe(false);
    expect(await imageInfo(page, out)).toEqual({ width: 50, height: 50 });
  });
  test("Content Credentials and other camera blocks are removed, and the result is clean", async ({ page }) => {
    await page.goto("/remove-exif");
    const clean = await makeImage(page, 60, 40);
    const block = (marker: number, payload: Buffer) =>
      Buffer.concat([Buffer.from([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255]), payload]);
    const credentials = block(0xeb, Buffer.from("JP\0\x01\0\0\0\x01\0\0\0\x18jumb\0\0\0\x10jumdc2pa-creator", "latin1"));
    const maker = block(0xe3, Buffer.from("Meta\0secret-device", "latin1"));
    const dirty = Buffer.concat([clean.subarray(0, 2), credentials, maker, clean.subarray(2)]);
    await page.locator("input[type=file]").first().setInputFiles({ name: "signed.jpg", mimeType: "image/jpeg", buffer: dirty });
    await page.getByTestId("action").click();
    await expect(page.getByText(/Content Credentials/).first()).toBeVisible();
    await expect(page.getByText(/Other camera data/).first()).toBeVisible();
    const out = (await download(page)).data;
    expect(out.includes(Buffer.from("c2pa-creator"))).toBe(false);
    expect(out.includes(Buffer.from("secret-device"))).toBe(false);
    expect(await imageInfo(page, out)).toEqual({ width: 60, height: 40 });
    await page.locator("input[type=file]").first().setInputFiles({ name: "signed-clean.jpg", mimeType: "image/jpeg", buffer: out });
    await page.getByTestId("action").click();
    await expect(page.getByText(/No hidden details found/).first()).toBeVisible();
  });
});
