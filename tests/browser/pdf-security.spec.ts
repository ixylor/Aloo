import { test, expect, type Page } from "@playwright/test";
import { inflateSync } from "node:zlib";

const results = (page: Page) => page.getByRole("region", { name: "Results" });
const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });

/** A small, valid PDF with `pages` text pages "<label> page <n>"; `trailer` adds keys, `extra` adds objects. */
function makePdf(pages: number, label: string, more: { trailer?: string; catalog?: string; extra?: string[] } = {}) {
  const objects: string[] = [];
  const kids = Array.from({ length: pages }, (_, index) => `${3 + index * 2} 0 R`).join(" ");
  objects.push(`<< /Type /Catalog /Pages 2 0 R ${more.catalog ?? ""} >>`);
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  for (let index = 0; index < pages; index++) {
    const text = `BT /F1 24 Tf 72 720 Td (${label} page ${index + 1}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + index * 2} 0 R ` +
      `/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>`);
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  objects.push(...(more.extra ?? []));
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${more.trailer ?? ""} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

/** The text drawn on each page, from the (possibly compressed) content streams, in file order. */
function pageTexts(data: Buffer) {
  const text = data.toString("latin1");
  const found: string[] = [];
  for (const match of text.matchAll(/(?<!end)stream\r?\n/g)) {
    const start = match.index! + match[0].length;
    const raw = data.subarray(start, text.indexOf("endstream", start));
    let content = raw.toString("latin1");
    try { content = inflateSync(raw).toString("latin1"); } catch { /* not compressed */ }
    for (const shown of content.matchAll(/\(([^)]*page \d+)\) Tj/g)) found.push(shown[1]);
  }
  return found;
}

/** A tiny reader for the last trailer dictionary (files written with a cross-reference table). */
function trailerOf(data: Buffer) {
  const text = data.toString("latin1");
  const match = /^trailer\s*<<([\s\S]*?)>>\s*startxref/.exec(text.slice(text.lastIndexOf("trailer")));
  expect(match).not.toBeNull();
  return match![1];
}

async function save(page: Page, name: RegExp | string) {
  const [download] = await Promise.all([page.waitForEvent("download"), results(page).getByRole("link", { name }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), data: Buffer.concat(chunks) };
}

test("protect → unlock: the right password gives back the same pages; a wrong one says so plainly", async ({ page }) => {
  const original = makePdf(3, "Aadhaar");
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });

  await page.goto("/protect-pdf");
  expect(wasm).toEqual([]);
  await page.locator("#images").setInputFiles(pdf("eaadhaar.pdf", original));
  await expect(page.locator("#pdf-file")).toContainText("eaadhaar.pdf · 3 pages");
  const protect = page.getByRole("button", { name: "Protect PDF" });
  await page.getByLabel("Password", { exact: true }).fill("ASHA1990");
  await page.getByLabel("Type it again").fill("ASHA199");
  await expect(page.locator("#protect-status")).toHaveText("The two passwords are not the same.");
  await expect(protect).toBeDisabled();
  await page.getByLabel("Type it again").fill("ASHA1990");
  await protect.click();
  await expect(results(page).getByText(/eaadhaar-protected\.pdf · 3 pages ·/)).toBeVisible();
  const locked = await save(page, "Download eaadhaar-protected.pdf");
  expect(locked.data.toString("latin1")).toMatch(/\/Encrypt/);
  expect(locked.data.toString("latin1")).not.toContain("ASHA1990");
  expect(pageTexts(locked.data)).toEqual([]);

  await page.goto("/unlock-pdf");
  await page.locator("#images").setInputFiles(pdf("eaadhaar.pdf", locked.data));
  await expect(page.locator("#pdf-file")).toContainText("eaadhaar.pdf · needs a password to open");
  const field = page.getByLabel("Password of this PDF");
  await expect(field).toBeFocused();
  await field.fill("asha1990");
  await field.press("Enter");
  await expect(results(page)).toContainText("That password doesn't open this PDF.");
  await expect(results(page).getByRole("link")).toHaveCount(0);
  await field.fill("ASHA1990");
  await expect(results(page)).toBeHidden();
  await page.getByRole("button", { name: "Open" }).click();
  await expect(results(page).getByText(/eaadhaar-unlocked\.pdf · 3 pages ·/)).toBeVisible();
  await expect(field).toHaveValue("");
  const unlocked = await save(page, "Download eaadhaar-unlocked.pdf");
  expect(unlocked.name).toBe("eaadhaar-unlocked.pdf");
  expect(unlocked.data.toString("latin1")).not.toMatch(/\/Encrypt/);
  expect(pageTexts(unlocked.data)).toEqual(pageTexts(original));
  expect(pageTexts(unlocked.data)).toEqual(["Aadhaar page 1", "Aadhaar page 2", "Aadhaar page 3"]);

  // The unlocked copy now works in the other PDF tools.
  await page.goto("/rotate-pdf");
  await page.locator("#images").setInputFiles(pdf("eaadhaar-unlocked.pdf", unlocked.data));
  await expect(page.locator("#pdf-file")).toContainText("eaadhaar-unlocked.pdf · 3 pages");
});

test("unlock: a PDF without a password says there is nothing to unlock", async ({ page }) => {
  await page.goto("/unlock-pdf");
  await page.locator("#images").setInputFiles(pdf("plain.pdf", makePdf(1, "Plain")));
  await expect(page.locator("#pdf-file")).toContainText("plain.pdf · has no password");
  await expect(page.locator("#unlock-status")).toHaveText(/already opens without a password/);
  await expect(page.getByRole("button", { name: "Open" })).toBeHidden();
});

test("repair: a PDF with a broken index is rebuilt and opens again", async ({ page }) => {
  const text = makePdf(3, "Repair").toString("latin1");
  // Bytes added after the header move every object, so the whole index points at the wrong places.
  const damaged = Buffer.from(text.replace("%PDF-1.4\n", "%PDF-1.4\n% moved by a broken editor\n"), "latin1");
  await page.goto("/repair-pdf");
  await page.locator("#images").setInputFiles(pdf("statement.pdf", damaged));
  await page.getByRole("button", { name: "Repair PDF" }).click();
  await expect(results(page).getByText(/statement-repaired\.pdf · 3 pages ·/)).toBeVisible();
  await expect(results(page)).toContainText("The file's index was damaged and has been rebuilt.");
  const repaired = await save(page, "Download statement-repaired.pdf");
  expect(pageTexts(repaired.data)).toEqual(["Repair page 1", "Repair page 2", "Repair page 3"]);

  await page.goto("/rotate-pdf");
  await page.locator("#images").setInputFiles(pdf("statement-repaired.pdf", repaired.data));
  await expect(page.locator("#pdf-file")).toContainText("statement-repaired.pdf · 3 pages");

  await page.goto("/repair-pdf");
  await page.locator("#images").setInputFiles(pdf("junk.pdf", Buffer.from("this is not a PDF at all")));
  await page.getByRole("button", { name: "Repair PDF" }).click();
  await expect(results(page)).toContainText("too damaged to repair");
  await expect(results(page).getByRole("link")).toHaveCount(0);
});

test("remove details: shows what was found, then removes /Info and XMP; pages stay the same", async ({ page }) => {
  const xmp = "<x:xmpmeta xmlns:x='adobe:ns:meta/'>Asha</x:xmpmeta>";
  const original = makePdf(2, "Visible", {
    catalog: "/Metadata 7 0 R",
    trailer: "/Info 8 0 R",
    extra: [
      `<< /Type /Metadata /Subtype /XML /Length ${xmp.length} >>\nstream\n${xmp}\nendstream`,
      "<< /Title (Bank statement) /Author (Asha Rao) /Producer (PDF Maker 9) /CreationDate (D:20240115093000+05'30') >>",
    ],
  });
  await page.goto("/pdf-remove-details");
  await page.locator("#images").setInputFiles(pdf("statement.pdf", original));
  await expect(page.locator("#pdf-file")).toContainText("statement.pdf · 5 details found");
  const found = page.getByRole("region", { name: "Details found" });
  await expect(found).toContainText("Bank statement");
  await expect(found).toContainText("Asha Rao");
  await expect(found).toContainText("2024-01-15 09:30 (+05:30)");
  await expect(found).toContainText("Hidden document details (XMP)");
  await page.getByRole("button", { name: "Remove details" }).click();
  await expect(results(page).getByText(/statement-clean\.pdf · 2 pages ·/)).toBeVisible();
  const clean = await save(page, "Download statement-clean.pdf");
  expect(trailerOf(original)).toMatch(/\/Info/);
  expect(trailerOf(clean.data)).not.toMatch(/\/Info/);
  expect(clean.data.toString("latin1")).not.toMatch(/\/Metadata|Bank statement|Asha|PDF Maker/);
  expect(pageTexts(clean.data)).toEqual(pageTexts(original));

  await page.locator("#images").setInputFiles(pdf("statement-clean.pdf", clean.data));
  await expect(page.locator("#pdf-file")).toContainText("no document details found");
  await expect(page.getByRole("button", { name: "Remove details" })).toBeDisabled();
});
