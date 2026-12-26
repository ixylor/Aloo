import { test, expect, type Page } from "@playwright/test";
import { inflateSync } from "node:zlib";

const results = (page: Page) => page.getByRole("region", { name: "Results" });

/** A small, valid PDF with `pages` text pages labelled "<label> page <n>", with a correct cross-reference table. */
function makePdf(pages: number, label: string) {
  const objects: string[] = [];
  const kids = Array.from({ length: pages }, (_, index) => `${3 + index * 2} 0 R`).join(" ");
  objects.push("<< /Type /Catalog /Pages 2 0 R >>");
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  for (let index = 0; index < pages; index++) {
    const text = `BT /F1 24 Tf 72 720 Td (${label} page ${index + 1}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + index * 2} 0 R ` +
      `/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>`);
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

const locked = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
  "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n" +
  "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\n" +
  "4 0 obj\n<< /Filter /Standard /V 1 /R 2 /P -4 /O <" + "ab".repeat(32) + "> /U <" + "cd".repeat(32) + "> >>\nendobj\n" +
  "trailer\n<< /Size 5 /Root 1 0 R /Encrypt 4 0 R /ID [<" + "00".repeat(16) + "> <" + "00".repeat(16) + ">] >>\n%%EOF\n", "latin1");

const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });

/** Page objects in a PDF written without object streams, in file order. */
function pageObjects(data: Buffer) {
  return [...data.toString("latin1").matchAll(/\/Type\s*\/Page(?![a-zA-Z])/g)].length;
}

/** The file as text, with compressed streams (page contents) unpacked so their words can be found. */
function words(data: Buffer) {
  const text = data.toString("latin1");
  const unpacked = [...text.matchAll(/stream\r?\n/g)].map((match) => {
    const start = match.index! + match[0].length;
    const end = text.indexOf("endstream", start);
    try {
      return inflateSync(data.subarray(start, end)).toString("latin1");
    } catch {
      return "";
    }
  });
  return [text, ...unpacked].join("\n");
}

/** Checks the header, the end marker and that startxref points at the cross-reference table. */
function checkStructure(data: Buffer) {
  const text = data.toString("latin1");
  expect(text.startsWith("%PDF-1.")).toBe(true);
  const start = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(text);
  expect(start).not.toBeNull();
  expect(text.slice(Number(start![1]), Number(start![1]) + 4)).toBe("xref");
}

async function save(page: Page, name: RegExp | string) {
  const [download] = await Promise.all([page.waitForEvent("download"), results(page).getByRole("link", { name }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), data: Buffer.concat(chunks) };
}

test("merge: two PDFs (2 + 3 pages) make one of 5 pages; the engine loads with the first file", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/merge-pdf");
  expect(wasm).toEqual([]);
  await page.locator("#images").setInputFiles([pdf("first.pdf", makePdf(2, "First")), pdf("second.pdf", makePdf(3, "Second"))]);
  const rows = page.getByRole("region", { name: "PDFs" }).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("first.pdf · 2 pages");
  await expect(rows.last()).toContainText("second.pdf · 3 pages");
  expect(wasm.some((url) => /\/pdfedit\.[0-9a-f]{16}\.wasm$/.test(url))).toBe(true);

  // Second first.
  await page.getByRole("button", { name: "Move second.pdf up" }).click();
  await expect(rows.first()).toContainText("second.pdf");
  await page.getByRole("button", { name: "Merge PDFs" }).click();
  await expect(results(page).getByText(/second-merged\.pdf · 5 pages ·/)).toBeVisible();
  const { name, data } = await save(page, "Download second-merged.pdf");
  expect(name).toBe("second-merged.pdf");
  checkStructure(data);
  expect(pageObjects(data)).toBe(5);
  const text = words(data);
  expect(text.indexOf("Second page 1")).toBeGreaterThan(-1);
  expect(text.indexOf("First page 2")).toBeGreaterThan(-1);
});

test("merge: a PDF with a password is named and blocks merging", async ({ page }) => {
  await page.goto("/merge-pdf");
  await page.locator("#images").setInputFiles([pdf("open.pdf", makePdf(1, "Open")), pdf("locked.pdf", locked)]);
  const rows = page.getByRole("region", { name: "PDFs" }).getByRole("listitem");
  await expect(rows.last()).toContainText("locked.pdf · This PDF has a password. Unlock it first.");
  await expect(page.getByRole("button", { name: "Merge PDFs" })).toBeDisabled();
  await page.getByRole("button", { name: "Remove locked.pdf" }).click();
  await expect(page.getByRole("button", { name: "Merge PDFs" })).toBeDisabled();
});

test("split: a 3-page PDF becomes 3 PDFs, as separate files or one ZIP", async ({ page }) => {
  await page.goto("/split-pdf");
  await page.locator("#images").setInputFiles(pdf("report.pdf", makePdf(3, "Report")));
  await expect(page.locator("#pdf-file")).toContainText("report.pdf · 3 pages");
  await expect(page.locator("#split-status")).toHaveText("This makes 3 PDFs.");
  await page.getByLabel("Save as").selectOption("files");
  await page.getByRole("button", { name: "Split PDF" }).click();
  await expect(results(page).getByText("3 PDFs", { exact: true })).toBeVisible();
  for (const number of [1, 2, 3]) {
    const { name, data } = await save(page, `Download report-page-${number}.pdf`);
    expect(name).toBe(`report-page-${number}.pdf`);
    checkStructure(data);
    expect(pageObjects(data)).toBe(1);
    expect(words(data)).toContain(`Report page ${number}`);
    for (const other of [1, 2, 3].filter((n) => n !== number)) expect(words(data)).not.toContain(`Report page ${other})`);
  }

  await page.getByLabel("Save as").selectOption("zip");
  await page.getByRole("button", { name: "Split PDF" }).click();
  const zip = await save(page, "Download report-split.zip");
  expect(zip.data.subarray(0, 4).toString("latin1")).toBe("PK\x03\x04");
  expect(zip.data.toString("latin1").split("PK\x01\x02").length - 1).toBe(3);
  expect(zip.data.toString("latin1")).toContain("report-page-2.pdf");
});

test("split: ranges, keep pages and remove pages", async ({ page }) => {
  await page.goto("/split-pdf");
  await page.locator("#images").setInputFiles(pdf("book.pdf", makePdf(5, "Book")));
  await expect(page.locator("#pdf-file")).toContainText("book.pdf · 5 pages");

  await page.getByLabel("One PDF for each range").check();
  await page.getByLabel("Pages", { exact: true }).fill("1-2, 9");
  await expect(page.locator("#split-status")).toHaveText("Page 9 is past the end: this PDF has 5 pages.");
  await expect(page.getByRole("button", { name: "Split PDF" })).toBeDisabled();
  await page.getByLabel("Pages", { exact: true }).fill("1-2, 4-");
  await expect(page.locator("#split-status")).toHaveText("This makes 2 PDFs.");

  await page.getByLabel("Keep pages (one PDF)").check();
  await page.getByLabel("Pages", { exact: true }).fill("2, 4");
  await expect(page.locator("#split-status")).toHaveText("The new PDF will have 2 pages.");
  await page.getByRole("button", { name: "Split PDF" }).click();
  const kept = await save(page, "Download book-pages.pdf");
  expect(pageObjects(kept.data)).toBe(2);
  expect(words(kept.data)).toContain("Book page 4");
  expect(words(kept.data)).not.toContain("Book page 3");

  await page.getByLabel("Remove pages (one PDF)").check();
  await page.getByLabel("Pages", { exact: true }).fill("1-2");
  await page.getByRole("button", { name: "Split PDF" }).click();
  const left = await save(page, "Download book-edited.pdf");
  checkStructure(left.data);
  expect(pageObjects(left.data)).toBe(3);
  expect(words(left.data)).not.toContain("Book page 1)");
});

test("split and rotate: a PDF with a password asks to unlock it first", async ({ page }) => {
  for (const route of ["/split-pdf", "/rotate-pdf"]) {
    await page.goto(route);
    await page.locator("#images").setInputFiles(pdf("locked.pdf", locked));
    await expect(page.locator("#pdf-file")).toHaveText("locked.pdf: This PDF has a password. Unlock it first.");
    await expect(page.getByRole("button", { name: /Split PDF|Rotate PDF/ })).toBeDisabled();
  }
});

test("rotate: all pages, or only the chosen ones, get /Rotate", async ({ page }) => {
  await page.goto("/rotate-pdf");
  await page.locator("#images").setInputFiles(pdf("scan.pdf", makePdf(3, "Scan")));
  await expect(page.locator("#pdf-file")).toContainText("scan.pdf · 3 pages");
  await page.getByRole("button", { name: "Rotate PDF" }).click();
  await expect(results(page).getByText(/scan-rotated\.pdf · 3 pages ·/)).toBeVisible();
  const all = await save(page, "Download scan-rotated.pdf");
  checkStructure(all.data);
  expect(pageObjects(all.data)).toBe(3);
  expect(all.data.toString("latin1").match(/\/Rotate 90\b/g)).toHaveLength(3);

  await page.getByLabel("Direction").selectOption("180");
  await page.getByLabel("Only these pages").check();
  await page.getByLabel("Pages to turn").fill("2");
  await page.getByRole("button", { name: "Rotate PDF" }).click();
  const some = await save(page, "Download scan-rotated.pdf");
  expect(pageObjects(some.data)).toBe(3);
  expect(some.data.toString("latin1").match(/\/Rotate \d+/g)).toEqual(["/Rotate 180"]);
});
