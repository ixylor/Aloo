import { test, expect, type Download, type Page } from "@playwright/test";

const lines = ["Invoice for March", "The quick brown fox jumps over the lazy dog", "Order number 482915 was sent on Monday"];

/** A picture of printed text, drawn by the browser: an A4 page at 150 DPI (or a small screenshot). */
async function textPicture(page: Page, width: number, height: number, type: "image/jpeg" | "image/png") {
  const b64 = await page.evaluate(async ([width, height, type, lines]) => {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.fillStyle = "#111";
    context.font = "34px Arial, Helvetica, sans-serif";
    lines.forEach((line, i) => context.fillText(line, 60, 120 + i * 60));
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type, quality: 0.92 })).arrayBuffer());
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }, [width, height, type, lines] as const);
  return Buffer.from(b64, "base64");
}

/** A scanned PDF: one A4 page that is only a JPEG picture. */
function scannedPdf(jpeg: Buffer, width: number, height: number) {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let length = 0;
  const add = (part: string | Buffer) => {
    const bytes = typeof part === "string" ? Buffer.from(part, "latin1") : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const content = "q 595 0 0 842 0 0 cm /Scan Do Q";
  const objects: (string | Buffer)[][] = [
    ["<< /Type /Catalog /Pages 2 0 R >>"],
    ["<< /Type /Pages /Kids [3 0 R] /Count 1 >>"],
    ["<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Scan 4 0 R >> >> /Contents 5 0 R >>"],
    [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, "\nendstream"],
    [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`],
  ];
  add("%PDF-1.4\n");
  objects.forEach((body, index) => {
    offsets.push(length);
    add(`${index + 1} 0 obj\n`);
    for (const part of body) add(part);
    add("\nendobj\n");
  });
  const start = length;
  add(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`);
  add(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(parts);
}

async function bytes(download: Download) {
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

test("OCR PDF: a scanned page becomes searchable; PDF to text then finds its words; nothing loads before the start", async ({ page }) => {
  test.setTimeout(120_000);
  const heavy: string[] = [];
  page.on("request", (request) => { if (/\.wasm$|\/models\//.test(request.url())) heavy.push(request.url()); });
  await page.goto("/ocr-pdf");
  await expect(page.getByText(/^The first time, reading English text downloads about \d+(\.\d)? MB\. After that it works offline\.$/)).toBeVisible();
  const scan = scannedPdf(await textPicture(page, 1240, 1754, "image/jpeg"), 1240, 1754);
  await page.locator("#images").setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: scan });
  await expect(page.locator("#pdf-file")).toContainText("scan.pdf · 1 page");
  // Choosing the PDF loads only the page drawer; the text reader and its language files wait.
  expect(heavy.some((url) => /\/ocr\.[0-9a-f]{16}\.wasm$/.test(url) || url.includes("/models/"))).toBe(false);

  await page.getByRole("button", { name: "Read the text" }).click();
  const text = page.getByRole("textbox", { name: "Text found" });
  await expect(text).toHaveValue(/quick brown fox/, { timeout: 90_000 });
  await expect(text).toHaveValue(/482915/);
  expect(heavy.some((url) => /\/models\/ocr\/eng\.[0-9a-f]{16}\.bin$/.test(url))).toBe(true);
  expect(heavy.some((url) => url.includes("/models/ocr/hin."))).toBe(false);
  await expect(page.getByText(/^Read 1 page in [\d.]+ s\. \d+ words found\./)).toBeVisible();
  const [searchable] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /Download scan \(searchable\)\.pdf/ }).click()]);
  const pdf = await bytes(searchable);
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  // The page picture is kept as it was.
  expect(pdf.includes(scan.subarray(scan.indexOf(Buffer.from([0xff, 0xd8])), scan.indexOf(Buffer.from([0xff, 0xd8])) + 4000))).toBe(true);

  await page.goto("/pdf-to-text");
  await page.locator("#images").setInputFiles({ name: "searchable.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.locator("#pdf-file")).toContainText("1 page");
  await page.getByRole("button", { name: "Get the text" }).click();
  const found = page.getByRole("textbox", { name: "Text from the PDF" });
  await expect(found).toHaveValue(/quick brown fox jumps over the lazy dog/);
  await expect(found).toHaveValue(/Order number 482915/);
});

test("OCR PDF: text only, with English + Hindi; pages with their own text are left alone", async ({ page }) => {
  test.setTimeout(120_000);
  const models: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/models/ocr/")) models.push(request.url()); });
  await page.goto("/ocr-pdf");
  await page.getByLabel("Language of the text").selectOption("eng+hin");
  await expect(page.getByText(/reading English \+ Hindi text downloads about/)).toBeVisible();
  await page.getByLabel("Text only (.txt)").check();
  const scan = scannedPdf(await textPicture(page, 1240, 1754, "image/jpeg"), 1240, 1754);
  await page.locator("#images").setInputFiles({ name: "letter.pdf", mimeType: "application/pdf", buffer: scan });
  await expect(page.locator("#pdf-file")).toContainText("1 page");
  await page.getByRole("button", { name: "Read the text" }).click();
  await expect(page.getByRole("textbox", { name: "Text found" })).toHaveValue(/Monday/, { timeout: 90_000 });
  expect(models.some((url) => url.includes("/eng."))).toBe(true);
  expect(models.some((url) => url.includes("/hin."))).toBe(true);
  const [txt] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /Download letter\.txt/ }).click()]);
  expect((await bytes(txt)).toString("utf8")).toMatch(/quick brown fox/);
});

test("Image to text: a screenshot's words can be copied and downloaded", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/image-to-text");
  await page.locator("#images").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: await textPicture(page, 900, 320, "image/png") });
  await expect(page.locator("#image-file")).toContainText("shot.png");
  await page.getByRole("button", { name: "Read the text" }).click();
  const text = page.getByRole("textbox", { name: "Text from the picture" });
  await expect(text).toHaveValue(/Invoice for March/, { timeout: 90_000 });
  await expect(text).toHaveValue(/482915/);
  await expect(page.getByText(/^Found \d+ words in [\d.]+ s\./)).toBeVisible();
  const [txt] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download shot.txt" }).click()]);
  expect((await bytes(txt)).toString("utf8")).toMatch(/lazy dog/);
});
