import { test, expect, type Page } from "@playwright/test";

const results = (page: Page) => page.getByRole("region", { name: "Results" });
const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });

/** A JPEG of one solid colour, made by the browser. */
async function solidJpeg(page: Page, width: number, height: number, colour: string) {
  const b64 = await page.evaluate(async ([width, height, colour]) => {
    const canvas = new OffscreenCanvas(width as number, height as number);
    const context = canvas.getContext("2d")!;
    context.fillStyle = colour as string;
    context.fillRect(0, 0, width as number, height as number);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.95 })).arrayBuffer());
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }, [width, height, colour] as const);
  return Buffer.from(b64, "base64");
}

/** Size of a picture and the colour of its centre pixel, read by the browser. */
async function pictureInfo(page: Page, data: Buffer) {
  return page.evaluate(async (b64) => {
    const text = atob(b64);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = text.charCodeAt(i);
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const centre = Array.from(context.getImageData(bitmap.width >> 1, bitmap.height >> 1, 1, 1).data);
    return { width: bitmap.width, height: bitmap.height, centre };
  }, data.toString("base64"));
}

async function save(page: Page, name: RegExp | string) {
  const [download] = await Promise.all([page.waitForEvent("download"), results(page).getByRole("link", { name }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), data: Buffer.concat(chunks) };
}

/** Images to PDF: two solid-colour pictures on A4 pages with no margin. */
async function makePdfInSite(page: Page) {
  await page.goto("/images-to-pdf");
  const red = await solidJpeg(page, 420, 594, "rgb(220, 20, 30)");
  const blue = await solidJpeg(page, 420, 594, "rgb(20, 40, 210)");
  await page.locator("#images").setInputFiles([
    { name: "red.jpg", mimeType: "image/jpeg", buffer: red },
    { name: "blue.jpg", mimeType: "image/jpeg", buffer: blue },
  ]);
  await page.getByLabel("Margin").selectOption("none");
  await page.getByRole("button", { name: "Make PDF" }).click();
  await expect(results(page).getByText(/· 2 pages ·/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), results(page).getByRole("link", { name: /download/i }).first().click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function near(actual: number[], expected: number[], tolerance = 10) {
  expected.forEach((value, index) => expect(Math.abs(actual[index] - value), `channel ${index}`).toBeLessThanOrEqual(tolerance));
}

test("images to PDF → PDF to images: sizes match the DPI and colours match; the engine loads with the file", async ({ page }) => {
  const made = await makePdfInSite(page);
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/pdf-to-images");
  expect(wasm).toEqual([]);
  await page.locator("#images").setInputFiles(pdf("colours.pdf", made));
  await expect(page.locator("#pdf-file")).toContainText("colours.pdf · 2 pages");
  expect(wasm.some((url) => /\/pdfrender\.[0-9a-f]{16}\.wasm$/.test(url))).toBe(true);
  await expect(page.getByRole("region", { name: "Page previews" }).getByRole("listitem")).toHaveCount(2);

  // One page as PNG at 150 DPI: A4 is 1240 × 1754 pixels.
  await page.getByLabel("Pages").fill("2");
  await page.getByLabel("Format").selectOption("png");
  await page.getByRole("button", { name: "Save pictures" }).click();
  const png = await save(page, "Download colours-page-2.png");
  expect(png.name).toBe("colours-page-2.png");
  const second = await pictureInfo(page, png.data);
  expect([second.width, second.height]).toEqual([1240, 1754]);
  near(second.centre, [20, 40, 210, 255]);

  // Both pages as JPG at 72 DPI, separately.
  await page.getByLabel("Pages").fill("");
  await page.getByLabel("Format").selectOption("jpeg");
  await page.getByLabel("Quality").selectOption("72");
  await page.getByLabel("Save as").selectOption("files");
  await page.getByRole("button", { name: "Save pictures" }).click();
  await expect(results(page).getByText(/2 pictures · 72 DPI/)).toBeVisible();
  const first = await pictureInfo(page, (await save(page, "Download colours-page-1.jpg")).data);
  expect([first.width, first.height]).toEqual([595, 842]);
  near(first.centre, [220, 20, 30, 255]);

  // Both as one ZIP at 300 DPI.
  await page.getByLabel("Quality").selectOption("300");
  await page.getByLabel("Save as").selectOption("zip");
  await page.getByRole("button", { name: "Save pictures" }).click();
  const zip = await save(page, "Download colours-images.zip");
  expect(zip.data.subarray(0, 4).toString("latin1")).toBe("PK\x03\x04");
  const names = zip.data.toString("latin1");
  expect(names).toContain("colours-page-1.jpg");
  expect(names).toContain("colours-page-2.jpg");
});

test("a PDF with a password asks to be unlocked first; a damaged one says so", async ({ page }) => {
  await page.goto("/pdf-to-images");
  const locked = Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\n" +
    "4 0 obj\n<< /Filter /Standard /V 1 /R 2 /P -4 /O <" + "ab".repeat(32) + "> /U <" + "cd".repeat(32) + "> >>\nendobj\n" +
    "trailer\n<< /Size 5 /Root 1 0 R /Encrypt 4 0 R /ID [<" + "00".repeat(16) + "> <" + "00".repeat(16) + ">] >>\n%%EOF\n", "latin1");
  await page.locator("#images").setInputFiles(pdf("eaadhaar.pdf", locked));
  await expect(page.locator("#pdf-file")).toContainText("eaadhaar.pdf: This PDF has a password. Unlock it first");
  await expect(page.getByRole("button", { name: "Save pictures" })).toBeDisabled();

  await page.locator("#images").setInputFiles(pdf("broken.pdf", Buffer.from("this is not a PDF file at all")));
  await expect(page.locator("#pdf-file")).toContainText("broken.pdf: This file could not be read as a PDF");
  await expect(page.getByRole("button", { name: "Save pictures" })).toBeDisabled();
});
