import { test, expect, type Page } from "@playwright/test";
import { inflateSync } from "node:zlib";

/** A small, valid PDF with `pages` text pages labelled "<label> <n>", with a correct cross-reference table. */
function makePdf(pages: number, label: string) {
  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i * 2} 0 R`).join(" ")}] /Count ${pages} >>`];
  for (let index = 0; index < pages; index++) {
    const text = `BT /F1 24 Tf 72 720 Td (${label} ${index + 1}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + index * 2} 0 R ` +
      "/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>");
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });

function labels(data: Buffer) {
  const text = data.toString("latin1");
  const parts = [text, ...[...text.matchAll(/stream\r?\n/g)].map((match) => {
    const start = match.index! + match[0].length;
    try {
      return inflateSync(data.subarray(start, text.indexOf("endstream", start))).toString("latin1");
    } catch {
      return "";
    }
  })].join("\n");
  return [...parts.matchAll(/\(((?:Front|Back) \d+)\) Tj/g)].map((match) => match[1]);
}

async function save(page: Page) {
  const results = page.getByRole("region", { name: "Results" });
  const [download] = await Promise.all([page.waitForEvent("download"), results.getByRole("link", { name: /^Download/ }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), data: Buffer.concat(chunks) };
}

test("merge: front and back scans are put in page order, backs reversed by default", async ({ page }) => {
  await page.goto("/merge-pdf");
  await page.getByRole("radio", { name: "Front and back scans" }).check();
  await expect(page.locator("#drop-image")).toBeHidden();
  await page.getByLabel("Fronts").setInputFiles(pdf("fronts.pdf", makePdf(3, "Front")));
  await page.getByLabel("Backs", { exact: true }).setInputFiles(pdf("backs.pdf", makePdf(3, "Back")));
  await expect(page.locator("#merge-backs-info")).toHaveText(/3 pages/);
  await expect(page.getByLabel(/Backs were scanned in reverse order/)).toBeChecked();
  await page.getByRole("button", { name: "Merge fronts and backs" }).click();
  let saved = await save(page);
  expect(saved.name).toBe("fronts-front-and-back.pdf");
  expect(labels(saved.data)).toEqual(["Front 1", "Back 3", "Front 2", "Back 2", "Front 3", "Back 1"]);

  await page.getByLabel(/Backs were scanned in reverse order/).uncheck();
  await page.getByRole("button", { name: "Merge fronts and backs" }).click();
  saved = await save(page);
  expect(labels(saved.data)).toEqual(["Front 1", "Back 1", "Front 2", "Back 2", "Front 3", "Back 3"]);
});

test("merge: front and back scans with different page counts say so plainly", async ({ page }) => {
  await page.goto("/merge-pdf");
  await page.getByRole("radio", { name: "Front and back scans" }).check();
  await page.getByLabel("Fronts").setInputFiles(pdf("fronts.pdf", makePdf(3, "Front")));
  await page.getByLabel("Backs", { exact: true }).setInputFiles(pdf("backs.pdf", makePdf(2, "Back")));
  await expect(page.locator("#merge-status")).toHaveText("The fronts PDF has 3 pages and the backs PDF has 2. They need the same number of pages, one back for each front.");
  await expect(page.getByRole("button", { name: "Merge fronts and backs" })).toBeDisabled();
  // Back to the usual merge.
  await page.getByRole("radio", { name: "PDFs one after another" }).check();
  await expect(page.locator("#drop-image")).toBeVisible();
  await expect(page.locator("#merge-status")).toHaveText("");
});
