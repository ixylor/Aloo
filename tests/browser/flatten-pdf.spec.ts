import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createPdfRenderEngine } from "../../engines/pdfrender/js/pdfrender";

/** A one-page PDF with a filled text field that has no drawn appearance (as many form fillers leave it). */
function formPdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] /NeedAppearances true /DA (/Helv 0 Tf 0 g) /DR << /Font << /Helv 5 0 R >> >> >> >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Annots [4 0 R] /Resources << >> >>",
    "<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Asha Kumari) /Rect [20 80 280 120] /P 3 0 R /F 4 /DA (/Helv 24 Tf 0 g) >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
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

test("flatten: a filled form becomes part of the page, with a plain warning first", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/flatten-pdf");
  expect(wasm).toEqual([]);
  await expect(page.getByText("Filled forms can't be changed after this.")).toBeVisible();
  await page.locator("#images").setInputFiles({ name: "form.pdf", mimeType: "application/pdf", buffer: formPdf() });
  await expect(page.locator("#pdf-file")).toContainText("form.pdf · 1 page");
  await page.getByRole("button", { name: "Flatten PDF" }).click();
  const results = page.getByRole("region", { name: "Results" });
  await expect(results).toContainText("1 form field or comment is now part of the pages.");
  const [download] = await Promise.all([page.waitForEvent("download"), results.getByRole("link", { name: "Download form-flattened.pdf" }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  const data = Buffer.concat(chunks);
  expect(data.toString("latin1")).not.toContain("/AcroForm");
  expect(data.toString("latin1")).not.toContain("/Widget");

  // The answer is drawn on the page.
  const render = await createPdfRenderEngine(readFileSync("engines/pdfrender/build/pdfrender.wasm"));
  render.open(new Uint8Array(data));
  const { pixels } = render.render(0, 300, 200);
  let dark = 0;
  for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 128) dark++;
  expect(dark).toBeGreaterThan(50);
});

test("flatten: a PDF with a password asks to unlock it first", async ({ page }) => {
  const locked = Buffer.from(
    "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\n" +
    "4 0 obj\n<< /Filter /Standard /V 1 /R 2 /P -4 /O <" + "ab".repeat(32) + "> /U <" + "cd".repeat(32) + "> >>\nendobj\n" +
    "trailer\n<< /Size 5 /Root 1 0 R /Encrypt 4 0 R /ID [<" + "00".repeat(16) + "> <" + "00".repeat(16) + ">] >>\n%%EOF\n", "latin1");
  await page.goto("/flatten-pdf");
  await page.locator("#images").setInputFiles({ name: "locked.pdf", mimeType: "application/pdf", buffer: locked });
  await expect(page.locator("#pdf-file")).toContainText("This PDF has a password. Unlock it first.");
  await expect(page.getByRole("button", { name: "Flatten PDF" })).toBeDisabled();
});
