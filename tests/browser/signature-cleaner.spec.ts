import { test, expect, type Page } from "@playwright/test";

/** A phone photo: paper with a shadow falling across it and dark strokes. */
const photo = async (page: Page, name: string, ink = true, width = 1000, height = 600) => {
  const b64 = await page.evaluate(async ({ ink, width, height }) => {
    const canvas = new OffscreenCanvas(width, height), context = canvas.getContext("2d")!;
    const shade = context.createLinearGradient(0, 0, width, 0); shade.addColorStop(0, "#eeece6"); shade.addColorStop(1, "#8e8c86");
    context.fillStyle = shade; context.fillRect(0, 0, width, height);
    if (ink) { context.strokeStyle = "#1c2050"; context.lineWidth = 10; context.beginPath(); context.moveTo(300, 300); context.bezierCurveTo(400, 180, 500, 420, 700, 300); context.stroke(); }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: .92 })).arrayBuffer());
    let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, { ink, width, height });
  return { name, mimeType: "image/jpeg", buffer: Buffer.from(b64, "base64") };
};
async function save(page: Page, name: string) {
  const link = page.getByRole("link", { name });
  const [file] = await Promise.all([page.waitForEvent("download"), link.click()]);
  const chunks: Buffer[] = []; for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}
function look(page: Page, data: Buffer) {
  return page.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))]));
    const { width, height } = bitmap, context = new OffscreenCanvas(width, height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, width, height).data;
    let dark = 0, white = 0, clear = 0, grey = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const low = Math.min(pixels[i], pixels[i + 1], pixels[i + 2]);
      if (pixels[i + 3] < 10) clear++; else if (low > 235) white++; else if (low < 110) dark++; else grey++;
    }
    const all = width * height, corner = [...context.getImageData(1, 1, 1, 1).data];
    return { width, height, dark: dark / all, white: white / all, clear: clear / all, grey: grey / all, corner };
  }, data.toString("base64"));
}
const input = (page: Page) => page.locator("input[type=file]").first();

test("a shadowed phone photo becomes a clean signature at the exact size and KB", async ({ page }) => {
  await page.goto("/signature-cleaner");
  await expect(page.getByRole("combobox", { name: "What is it?" })).toHaveValue("signature");
  await input(page).setInputFiles(await photo(page, "sign.jpg"));
  await page.getByRole("combobox", { name: "Size for" }).selectOption("own");
  await page.getByLabel("Width (px)").fill("400");
  await page.getByLabel("Height (px)").fill("160");
  await page.getByLabel("Smallest size (KB)").fill("10");
  await page.getByLabel("Largest size (KB)").fill("20");
  await page.getByTestId("action").click();
  await expect(page.getByText(/400 × 160 px/)).toBeVisible();
  const jpg = await save(page, "Download JPG");
  expect(jpg.name).toBe("signature.jpg");
  expect(jpg.data.length).toBeGreaterThanOrEqual(10 * 1024);
  expect(jpg.data.length).toBeLessThanOrEqual(20_000);
  const seen = await look(page, jpg.data);
  expect([seen.width, seen.height]).toEqual([400, 160]);
  expect(seen.corner.slice(0, 3).every((value) => value > 245)).toBe(true);
  expect(seen.white).toBeGreaterThan(.75);
  expect(seen.dark).toBeGreaterThan(.02);
  expect(seen.grey).toBeLessThan(.12);

  const png = await save(page, "Download see-through PNG");
  expect(png.name).toBe("signature.png");
  const cut = await look(page, png.data);
  expect(cut.clear).toBeGreaterThan(.5);
  expect(cut.dark).toBeGreaterThan(.02);
  // Cut close to the signature: the photo was 1000 x 600, the signature is about 410 wide.
  expect(cut.width).toBeGreaterThan(380);
  expect(cut.width).toBeLessThan(560);
});

test("thumb impression, ink colour, keeping the whole photo and turning it", async ({ page }) => {
  await page.goto("/signature-cleaner");
  await input(page).setInputFiles(await photo(page, "thumb.jpg"));
  await page.getByRole("combobox", { name: "What is it?" }).selectOption("thumb");
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: "Download JPG" })).toBeVisible();
  expect((await save(page, "Download JPG")).name).toBe("thumb-impression.jpg");
  await page.getByRole("combobox", { name: "Ink colour" }).selectOption("black");
  await page.getByLabel("Cut close to the ink").uncheck();
  await page.getByTestId("action").click();
  await expect.poll(async () => { const { width, height } = await look(page, (await save(page, "Download see-through PNG")).data); return width / height; }).toBeCloseTo(1000 / 600, 1);
  await page.getByRole("button", { name: "Turn" }).click();
  await page.getByTestId("action").click();
  await expect.poll(async () => { const { width, height } = await look(page, (await save(page, "Download see-through PNG")).data); return width / height; }).toBeCloseTo(600 / 1000, 1);
});

test("blank paper, a broken file and impossible limits get plain messages", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/signature-cleaner");
  await input(page).setInputFiles(await photo(page, "blank.jpg", false));
  await page.getByTestId("action").click();
  await expect(page.getByText(/no ink found/i)).toBeVisible();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);
  await input(page).setInputFiles({ name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") });
  await expect(page.getByText(/could not be opened/i)).toBeVisible();
  await input(page).setInputFiles(await photo(page, "sign.jpg"));
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: "Download JPG" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("combobox", { name: "Size for" }).selectOption("own");
  await page.getByLabel("Smallest size (KB)").fill("50");
  await page.getByLabel("Largest size (KB)").fill("20");
  await expect(page.getByText(/smallest size must be less than the largest/i)).toBeVisible();
  await expect(page.getByRole("link", { name: "Download JPG" })).toHaveCount(0);
});
