import { test, expect, type Page } from "@playwright/test";
import { makeImage } from "./helpers";

/** A PDF of the given page dictionaries (without /Type and /Parent); each page draws a small blue square. */
function pdfOf(pages: string[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${i + 4} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Length 22 >>\nstream\n0 0 1 rg 0 0 9 9 re f\nendstream",
    ...pages.map((page) => `<< /Type /Page /Parent 2 0 R ${page} /Contents 3 0 R /Resources << >> >>`),
  ];
  let body = "%PDF-1.7\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

/** Share of non-white pixels in a box of the preview canvas, given as shares of its width and height. */
function previewInk(page: Page, box: [number, number, number, number]) {
  return page.locator("#watermark-preview canvas").evaluate((canvas: HTMLCanvasElement, [x0, y0, x1, y1]) => {
    const drawing = canvas.getContext("2d")!;
    const left = Math.floor(x0 * canvas.width), top = Math.floor(y0 * canvas.height);
    const width = Math.max(1, Math.floor((x1 - x0) * canvas.width)), height = Math.max(1, Math.floor((y1 - y0) * canvas.height));
    const { data } = drawing.getImageData(left, top, width, height);
    let inked = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) inked++;
    return inked / (width * height);
  }, box);
}

async function downloaded(page: Page) {
  const results = page.getByRole("region", { name: "Results" });
  const [file] = await Promise.all([page.waitForEvent("download"), results.getByRole("link", { name: /^Download / }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}

test("watermark: text across the middle of every page, shown in a preview of page 1", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/watermark-pdf");
  expect(wasm).toEqual([]);
  await page.locator("#images").setInputFiles({ name: "letter.pdf", mimeType: "application/pdf", buffer: pdfOf(["/MediaBox [0 0 400 300]", "/MediaBox [0 0 400 300]"]) });
  await expect(page.locator("#pdf-file")).toContainText("letter.pdf · 2 pages");
  await page.getByLabel("Text", { exact: true }).fill("HHHHHH");
  await page.getByLabel("Angle").selectOption("0");
  await page.getByLabel("Strength").selectOption("1");
  await page.locator("#mark-colour").selectOption("#000000");
  await page.getByRole("button", { name: "Add watermark" }).click();
  const results = page.getByRole("region", { name: "Results" });
  await expect(results).toContainText("The watermark is on every page.");
  await expect(page.locator("#watermark-preview")).toBeVisible();
  await expect(page.locator("#watermark-preview figcaption")).toHaveText("Page 1 of the new PDF");
  // Letters in the middle of the page; corners empty apart from the page's own square.
  expect(await previewInk(page, [0.3, 0.4, 0.7, 0.6])).toBeGreaterThan(0.2);
  expect(await previewInk(page, [0.8, 0, 1, 0.2])).toBe(0);
  const { name, data } = await downloaded(page);
  expect(name).toBe("letter-watermarked.pdf");
  const text = data.toString("latin1");
  expect(text).toContain("/AllooStamp1");
  expect(text).toContain("/BaseFont /Helvetica");
});

test("watermark: Hindi text is drawn as a picture, on the chosen pages only, on a turned page", async ({ page }) => {
  await page.goto("/watermark-pdf");
  await page.locator("#images").setInputFiles({ name: "form.pdf", mimeType: "application/pdf", buffer: pdfOf(["/MediaBox [0 0 300 400] /Rotate 90", "/MediaBox [0 0 300 400]"]) });
  await expect(page.locator("#pdf-file")).toContainText("2 pages");
  await page.getByLabel("Text", { exact: true }).fill("गोपनीय");
  await expect(page.getByText("drawn as a picture")).toBeVisible();
  await page.getByLabel("Angle").selectOption("0");
  await page.getByLabel("Strength").selectOption("1");
  await page.locator("#mark-colour").selectOption("#000000");
  await page.getByLabel("Pages").fill("1");
  await page.getByRole("button", { name: "Add watermark" }).click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("The watermark is on 1 of 2 pages.");
  await expect(page.locator("#watermark-preview")).toBeVisible();
  // Page 1 is shown turned (400 × 300): the picture sits in its middle.
  const shape = await page.locator("#watermark-preview canvas").evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.height);
  expect(shape).toBeCloseTo(4 / 3, 1);
  expect(await previewInk(page, [0.35, 0.4, 0.65, 0.6])).toBeGreaterThan(0.05);
  expect(await previewInk(page, [0.05, 0, 0.18, 0.2])).toBe(0);
  const text = (await downloaded(page)).data.toString("latin1");
  expect(text).toContain("/SMask");
  expect(text).not.toContain("/BaseFont /Helvetica /Encoding");
});

test("watermark: a picture, repeated across the page", async ({ page }) => {
  const logo = await makeImage(page, 60, 30, "image/png");
  await page.goto("/watermark-pdf");
  await page.locator("#images").setInputFiles({ name: "photo.pdf", mimeType: "application/pdf", buffer: pdfOf(["/MediaBox [0 0 300 300]"]) });
  await expect(page.locator("#pdf-file")).toContainText("1 page");
  await page.locator("#mark-kind").selectOption("picture");
  await expect(page.getByRole("button", { name: "Add watermark" })).toBeDisabled();
  await expect(page.locator("#watermark-status")).toHaveText("Choose a picture for the watermark.");
  await page.getByLabel("Picture (JPG, PNG or WebP)").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: logo });
  await page.getByLabel("Width (share of the page)").selectOption("0.2");
  await page.getByLabel("Strength").selectOption("1");
  await page.getByLabel("Repeat across the page").check();
  await expect(page.getByLabel("Place")).toBeHidden();
  await page.getByRole("button", { name: "Add watermark" }).click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("The watermark is on every page.");
  await expect(page.locator("#watermark-preview")).toBeVisible();
  // Tiles reach every quarter of the page.
  for (const box of [[0, 0, 0.5, 0.5], [0.5, 0, 1, 0.5], [0, 0.5, 0.5, 1], [0.5, 0.5, 1, 1]] as const) {
    expect(await previewInk(page, [...box])).toBeGreaterThan(0.05);
  }
  expect((await downloaded(page)).data.toString("latin1")).toContain("/DCTDecode");
});

test("watermark: a PDF with a password asks to unlock it first; a bad page range says why", async ({ page }) => {
  await page.goto("/watermark-pdf");
  await page.locator("#images").setInputFiles({ name: "short.pdf", mimeType: "application/pdf", buffer: pdfOf(["/MediaBox [0 0 100 100]"]) });
  await expect(page.locator("#pdf-file")).toContainText("1 page");
  await page.getByLabel("Pages").fill("4");
  await page.getByRole("button", { name: "Add watermark" }).click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("Page 4 is past the end");
  const locked = Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\n" +
    "4 0 obj\n<< /Filter /Standard /V 1 /R 2 /P -4 /O <" + "ab".repeat(32) + "> /U <" + "cd".repeat(32) + "> >>\nendobj\n" +
    "trailer\n<< /Size 5 /Root 1 0 R /Encrypt 4 0 R /ID [<" + "00".repeat(16) + "> <" + "00".repeat(16) + ">] >>\n%%EOF\n", "latin1");
  await page.locator("#images").setInputFiles({ name: "locked.pdf", mimeType: "application/pdf", buffer: locked });
  await expect(page.locator("#pdf-file")).toContainText("This PDF has a password. Unlock it first.");
  await expect(page.getByRole("button", { name: "Add watermark" })).toBeDisabled();
});
