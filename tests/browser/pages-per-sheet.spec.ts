import { test, expect, type Page } from "@playwright/test";

/** A PDF whose pages are each filled with one colour (r g b) and have a white square at their origin. */
function pdfOf(pages: { box: string; colour: string }[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`,
    ...pages.flatMap(({ box, colour }, i) => {
      const content = `${colour} rg -1000 -1000 3000 3000 re f 1 1 1 rg 0 0 60 60 re f`;
      return [
        `<< /Type /Page /Parent 2 0 R ${box} /Contents ${4 + i * 2} 0 R /Resources << >> >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      ];
    }),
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

/** The colour at a point of the preview, given as shares of its width and height. */
function previewAt(page: Page, x: number, y: number) {
  return page.locator("#sheet-preview canvas").evaluate((canvas: HTMLCanvasElement, [x, y]) => {
    const [r, g, b] = canvas.getContext("2d")!.getImageData(Math.floor(x * canvas.width), Math.floor(y * canvas.height), 1, 1).data;
    return [r, g, b];
  }, [x, y]);
}

const shapeOf = (page: Page) => page.locator("#sheet-preview canvas").evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.height);
const red = "1 0 0", blue = "0 0 1", green = "0 1 0", grey = "0.5 0.5 0.5";

async function downloaded(page: Page) {
  const results = page.getByRole("region", { name: "Results" });
  const [file] = await Promise.all([page.waitForEvent("download"), results.getByRole("link", { name: /^Download / }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}

test("pages per sheet: two A4 pages side by side on a sideways sheet", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/pages-per-sheet");
  expect(wasm).toEqual([]);
  const a4 = "/MediaBox [0 0 595 842]";
  await page.locator("#images").setInputFiles({ name: "notes.pdf", mimeType: "application/pdf",
    buffer: pdfOf([{ box: a4, colour: red }, { box: a4, colour: blue }, { box: a4, colour: green }]) });
  await expect(page.locator("#pdf-file")).toContainText("notes.pdf · 3 pages");
  await page.getByRole("button", { name: "Make sheets" }).click();
  const results = page.getByRole("region", { name: "Results" });
  await expect(results).toContainText("3 pages on 2 sheets of A4 paper, sideways.");
  await expect(page.locator("#sheet-preview")).toBeVisible();
  expect(await shapeOf(page)).toBeCloseTo(842 / 595, 1);
  // Page 1 on the left, page 2 on the right.
  expect(await previewAt(page, 0.25, 0.6)).toEqual([255, 0, 0]);
  expect(await previewAt(page, 0.75, 0.6)).toEqual([0, 0, 255]);
  const { name, data } = await downloaded(page);
  expect(name).toBe("notes-2-per-sheet.pdf");
  expect(data.toString("latin1").match(/\/Type \/Page\b/g)?.length).toBe(2);
  expect(data.toString("latin1")).toContain("/MediaBox [ 0 0 841.89 595.276 ]");
});

test("pages per sheet: four to a sheet, down then across, with lines, a turned page upright", async ({ page }) => {
  await page.goto("/pages-per-sheet");
  const a4 = "/MediaBox [0 0 595 842]";
  // Page 2 is stored sideways and turned 90° to show upright.
  await page.locator("#images").setInputFiles({ name: "mixed.pdf", mimeType: "application/pdf",
    buffer: pdfOf([{ box: a4, colour: red }, { box: "/MediaBox [0 0 842 595] /Rotate 90", colour: blue }, { box: a4, colour: green }, { box: a4, colour: grey }]) });
  await expect(page.locator("#pdf-file")).toContainText("4 pages");
  await page.getByLabel("Pages per sheet").selectOption("4");
  await page.getByLabel("Order").selectOption("down");
  await page.getByLabel("Margin").selectOption("10");
  await page.getByLabel("Draw a line around each page").check();
  await page.getByRole("button", { name: "Make sheets" }).click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("4 pages on 1 sheet of A4 paper, upright.");
  await expect(page.locator("#sheet-preview")).toBeVisible();
  expect(await shapeOf(page)).toBeCloseTo(595 / 842, 1);
  // Down then across: 1 top left, 2 bottom left, 3 top right, 4 bottom right.
  expect(await previewAt(page, 0.25, 0.3)).toEqual([255, 0, 0]);
  expect(await previewAt(page, 0.25, 0.7)).toEqual([0, 0, 255]);
  expect(await previewAt(page, 0.75, 0.3)).toEqual([0, 255, 0]);
  const [r, g, b] = await previewAt(page, 0.75, 0.7);
  expect(Math.abs(r - 128) + Math.abs(g - 128) + Math.abs(b - 128)).toBeLessThan(12);
  // The turned page shows upright, filling its place from top to bottom (sideways it would leave white above and below).
  expect(await previewAt(page, 0.3, 0.56)).toEqual([0, 0, 255]);
  expect(await previewAt(page, 0.3, 0.94)).toEqual([0, 0, 255]);
  // Lines around the pages: a dark pixel just outside the red page's left edge area.
  const dark = await page.locator("#sheet-preview canvas").evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext("2d")!.getImageData(0, Math.floor(canvas.height * 0.3), Math.floor(canvas.width * 0.2), 1);
    for (let i = 0; i < data.length; i += 4) if (data[i] < 100 && data[i + 1] < 100 && data[i + 2] < 100) return true;
    return false;
  });
  expect(dark).toBe(true);
});
