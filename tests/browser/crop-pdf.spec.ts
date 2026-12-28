import { test, expect, type Page } from "@playwright/test";

/** A PDF of the given page dictionaries (without /Type and /Parent); each page draws a 40-point blue square at its origin. */
function pdfOf(pages: string[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${i + 4} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    "<< /Length 24 >>\nstream\n0 0 1 rg 0 0 40 40 re f\nendstream",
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
  return page.locator("#crop-preview canvas").evaluate((canvas: HTMLCanvasElement, [x0, y0, x1, y1]) => {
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

/** The result preview's shape and the share of blue pixels in a box of it. */
function previewBlue(page: Page, box: [number, number, number, number]) {
  return page.locator("#crop-preview canvas").evaluate((canvas: HTMLCanvasElement, [x0, y0, x1, y1]) => {
    const drawing = canvas.getContext("2d")!;
    const left = Math.floor(x0 * canvas.width), top = Math.floor(y0 * canvas.height);
    const width = Math.max(1, Math.floor((x1 - x0) * canvas.width)), height = Math.max(1, Math.floor((y1 - y0) * canvas.height));
    const { data } = drawing.getImageData(left, top, width, height);
    let blue = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 80 && data[i + 2] > 180) blue++;
    return blue / (width * height);
  }, box);
}

const shapeOf = (page: Page) => page.locator("#crop-preview canvas").evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.height);

test("crop: typed margins cut every page; the page says the hidden part stays in the file", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/crop-pdf");
  expect(wasm).toEqual([]);
  await expect(page.getByText("Cropping hides the edges; the hidden part is still inside the file.")).toBeVisible();
  await expect(page.getByText("Use Hide parts of a PDF to remove content.")).toBeVisible();
  await page.locator("#images").setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: pdfOf(["/MediaBox [0 0 400 300]", "/MediaBox [0 0 400 300]"]) });
  await expect(page.locator("#pdf-file")).toContainText("scan.pdf · 2 pages");
  await expect(page.locator("#crop-stage canvas")).toBeVisible();
  await expect(page.getByRole("button", { name: "Crop PDF" })).toBeDisabled();
  // 200 points off the right and 150 off the top leave the bottom left quarter, with the square in it.
  await page.getByLabel("Right (mm)").fill(String(200 / 72 * 25.4));
  await page.getByLabel("Top (mm)").fill(String(150 / 72 * 25.4));
  await page.getByRole("button", { name: "Crop PDF" }).click();
  const results = page.getByRole("region", { name: "Results" });
  await expect(results).toContainText("Every page is cropped. The hidden edges are still in the file.");
  await expect(page.locator("#crop-preview")).toBeVisible();
  expect(await shapeOf(page)).toBeCloseTo(200 / 150, 1);
  // The square is 40 of 200 by 40 of 150 points, at the bottom left.
  expect(await previewBlue(page, [0.02, 0.76, 0.18, 0.98])).toBeGreaterThan(0.9);
  expect(await previewBlue(page, [0.25, 0, 1, 0.7])).toBe(0);
  const { name, data } = await downloaded(page);
  expect(name).toBe("scan-cropped.pdf");
  const text = data.toString("latin1");
  expect(text.match(/\/CropBox \[ 0 0 200 150 \]/g)?.length).toBe(2);
  expect(text).toContain("/TrimBox [ 0 0 200 150 ]");
});

test("crop: draw the box on the page, on one page of a turned PDF", async ({ page }) => {
  await page.goto("/crop-pdf");
  await page.locator("#images").setInputFiles({ name: "turned.pdf", mimeType: "application/pdf", buffer: pdfOf(["/MediaBox [0 0 400 300]", "/MediaBox [0 0 300 400] /Rotate 90"]) });
  await expect(page.locator("#pdf-file")).toContainText("2 pages");
  await page.getByLabel("One page").check();
  await page.getByLabel("Page", { exact: true }).fill("2");
  await page.getByLabel("Page", { exact: true }).dispatchEvent("change");
  const canvas = page.locator("#crop-stage canvas");
  // Page 2 is shown turned: 400 wide and 300 tall, with its square at the top left.
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.width / element.height)).toBeCloseTo(4 / 3, 1);
  const box = (await canvas.boundingBox())!;
  // Draw from the top left corner to the middle: keep the top left quarter.
  await page.mouse.move(box.x + 1, box.y + 1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  expect(Number(await page.getByLabel("Right (mm)").inputValue())).toBeCloseTo(200 / 72 * 25.4, -1);
  expect(Number(await page.getByLabel("Bottom (mm)").inputValue())).toBeCloseTo(150 / 72 * 25.4, -1);
  expect(Number(await page.getByLabel("Left (mm)").inputValue())).toBeLessThan(2);
  await page.getByRole("button", { name: "Crop PDF" }).click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("Page 2 is cropped.");
  await expect(page.locator("#crop-preview figcaption")).toHaveText("Page 2 of the new PDF");
  expect(await shapeOf(page)).toBeCloseTo(4 / 3, 1);
  expect(await previewBlue(page, [0.03, 0.03, 0.17, 0.2])).toBeGreaterThan(0.8);
  const text = (await downloaded(page)).data.toString("latin1");
  expect(text.match(/\/CropBox/g)?.length).toBe(1);
  expect(text).toContain("/Rotate 90");
});

test("crop: the page to draw on is in view as soon as the PDF is added", async ({ page }) => {
  await page.goto("/crop-pdf");
  await page.locator("#images").setInputFiles({ name: "wide.pdf", mimeType: "application/pdf", buffer: pdfOf(["/MediaBox [0 0 400 300]"]) });
  const canvas = page.locator("#crop-stage canvas");
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  // At least its top half, without scrolling, so it is clear where to draw.
  expect(box.y + box.height / 2).toBeLessThan(page.viewportSize()!.height);
});
