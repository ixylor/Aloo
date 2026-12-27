import { test, expect, type Page } from "@playwright/test";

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
  return page.locator("#number-preview canvas").evaluate((canvas: HTMLCanvasElement, [x0, y0, x1, y1]) => {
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

test("page numbers: Page 1 of N at the bottom right of every page, shown in a preview", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/page-numbers-pdf");
  expect(wasm).toEqual([]);
  await page.locator("#images").setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: pdfOf(["/MediaBox [0 0 300 400]", "/MediaBox [0 0 300 400]", "/MediaBox [0 0 300 400]"]) });
  await expect(page.locator("#pdf-file")).toContainText("notes.pdf · 3 pages");
  await page.getByLabel("Style").selectOption("page-n-of-total");
  await page.getByLabel("Place").selectOption("bottom-right");
  await page.getByLabel("Text size").fill("16");
  await expect(page.locator("#number-example")).toHaveText("For example: Page 1 of 3, Page 2 of 3, Page 3 of 3");
  await page.getByRole("button", { name: "Add page numbers" }).click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("Every page has a number.");
  await expect(page.locator("#number-preview")).toBeVisible();
  expect(await previewInk(page, [0.5, 0.85, 1, 1])).toBeGreaterThan(0.02);
  expect(await previewInk(page, [0, 0, 1, 0.8])).toBe(0);
  const { name, data } = await downloaded(page);
  expect(name).toBe("notes-numbered.pdf");
  expect(data.toString("latin1")).toContain("/AllooStamp1");
});

test("page numbers: Bates numbers at the top left of a turned page, with the cover left out", async ({ page }) => {
  await page.goto("/page-numbers-pdf");
  await page.locator("#images").setInputFiles({ name: "case.pdf", mimeType: "application/pdf", buffer: pdfOf(["/MediaBox [0 0 300 400] /Rotate 90", "/MediaBox [0 0 300 400]"]) });
  await expect(page.locator("#pdf-file")).toContainText("2 pages");
  await page.getByLabel("Numbers").selectOption("bates");
  await expect(page.getByLabel("Style")).toBeHidden();
  await page.getByLabel("Text before the number").fill("ABC");
  await page.getByLabel("Digits").fill("6");
  await page.getByLabel("First number").fill("123");
  await page.getByLabel("Place").selectOption("top-left");
  await page.getByLabel("Text size").fill("18");
  await expect(page.locator("#number-example")).toHaveText("For example: ABC000123, ABC000124");
  await page.getByRole("button", { name: "Add page numbers" }).click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("Every page has a number.");
  await expect(page.locator("#number-preview")).toBeVisible();
  // Page 1 is shown turned (400 × 300), with its number at the top left.
  const shape = await page.locator("#number-preview canvas").evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.height);
  expect(shape).toBeCloseTo(4 / 3, 1);
  expect(await previewInk(page, [0.05, 0, 0.45, 0.2])).toBeGreaterThan(0.02);
  expect(await previewInk(page, [0.5, 0.25, 1, 0.9])).toBe(0);

  await page.getByLabel("No number on the first page (a cover)").check();
  await expect(page.locator("#number-example")).toHaveText("For example: ABC000123");
  await page.getByRole("button", { name: "Add page numbers" }).click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("1 of 2 pages have a number.");
  await expect(page.locator("#number-preview")).toBeVisible();
  expect(await previewInk(page, [0.05, 0, 0.45, 0.2])).toBe(0);
});

test("page numbers: options out of range say why and keep the button off", async ({ page }) => {
  await page.goto("/page-numbers-pdf");
  await page.locator("#images").setInputFiles({ name: "one.pdf", mimeType: "application/pdf", buffer: pdfOf(["/MediaBox [0 0 100 100]"]) });
  await expect(page.locator("#pdf-file")).toContainText("1 page");
  await page.getByLabel("Text size").fill("200");
  await expect(page.locator("#number-status")).toHaveText("Choose a text size from 6 to 72.");
  await expect(page.getByRole("button", { name: "Add page numbers" })).toBeDisabled();
  await page.getByLabel("Text size").fill("12");
  await page.getByLabel("Numbers").selectOption("bates");
  await page.getByLabel("Text before the number").fill("केस");
  await expect(page.locator("#number-status")).toContainText("English letters");
  await expect(page.getByRole("button", { name: "Add page numbers" })).toBeDisabled();
});
