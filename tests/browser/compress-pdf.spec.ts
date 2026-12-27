import { test, expect, type Page } from "@playwright/test";
import { deflateSync, inflateSync } from "node:zlib";

const results = (page: Page) => page.getByRole("region", { name: "Results" });
const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });

/** A grainy photo-like RGB picture, so its lossless copy is large. */
function photo(width: number, height: number, seed: number) {
  const rgb = Buffer.alloc(width * height * 3);
  let state = seed >>> 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      state = (state * 1664525 + 1013904223) >>> 0;
      const grain = (state / 2 ** 32 - 0.5) * 40;
      const at = (y * width + x) * 3;
      rgb[at] = Math.max(0, Math.min(255, 128 + 90 * Math.sin(x / 37 + seed) + grain));
      rgb[at + 1] = Math.max(0, Math.min(255, 128 + 90 * Math.cos(y / 23 - seed) + grain));
      rgb[at + 2] = Math.max(0, Math.min(255, 128 + 60 * Math.sin((x + y) / 51) + grain));
    }
  }
  return rgb;
}

/** A PDF of A4 pages with the text "Scan page <n>" and, when `width` is given, a full-page photo on each. */
function makePdf(pages: number, width = 0, height = 0) {
  const objects: Buffer[] = [];
  const add = (body: string | Buffer) => objects.push(typeof body === "string" ? Buffer.from(body, "latin1") : body);
  const perPage = width ? 3 : 2;
  const kids = Array.from({ length: pages }, (_, index) => `${3 + index * perPage} 0 R`).join(" ");
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(`<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`);
  for (let index = 0; index < pages; index++) {
    const first = 3 + index * perPage;
    const draw = width ? "q 595 0 0 842 0 0 cm /Im1 Do Q\n" : "";
    const text = `${draw}BT /F1 24 Tf 72 720 Td (Scan page ${index + 1}) Tj ET`;
    const xobject = width ? `/XObject << /Im1 ${first + 2} 0 R >>` : "";
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${first + 1} 0 R ` +
      `/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> ${xobject} >> >>`);
    add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
    if (width) {
      const data = deflateSync(photo(width, height, index + 1));
      add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB ` +
        `/BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]));
    }
  }
  const parts = [Buffer.from("%PDF-1.4\n", "latin1")];
  let at = parts[0].length;
  const offsets = objects.map((object, index) => {
    const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, "latin1"), object, Buffer.from("\nendobj\n", "latin1")]);
    parts.push(chunk);
    const offset = at;
    at += chunk.length;
    return offset;
  });
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`;
  parts.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(parts);
}

/** The text drawn on each page, from the (possibly compressed) streams. */
function pageTexts(data: Buffer) {
  const text = data.toString("latin1");
  const found: string[] = [];
  for (const match of text.matchAll(/(?<!end)stream\r?\n/g)) {
    const start = match.index! + match[0].length;
    const raw = data.subarray(start, text.indexOf("endstream", start));
    let content = raw.toString("latin1");
    try { content = inflateSync(raw).toString("latin1"); } catch { /* not compressed */ }
    for (const shown of content.matchAll(/\((Scan page \d+)\) Tj/g)) found.push(shown[1]);
  }
  return found;
}

async function save(page: Page, name: RegExp | string) {
  const [download] = await Promise.all([page.waitForEvent("download"), results(page).getByRole("link", { name }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), data: Buffer.concat(chunks) };
}

test("compress PDF: a scanned PDF lands under 200 KB with its pages and text kept", async ({ page }) => {
  test.setTimeout(120_000);
  const original = makePdf(2, 1240, 1754);
  expect(original.length).toBeGreaterThan(1024 * 1024);
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/compress-pdf");
  expect(wasm).toEqual([]);
  await expect(page.getByRole("button", { name: "200 KB" })).toHaveAttribute("aria-pressed", "true");
  await page.locator("#images").setInputFiles(pdf("scan.pdf", original));
  await expect(page.locator("#pdf-file")).toContainText("scan.pdf · 2 pages");
  await page.getByRole("button", { name: "Compress PDF" }).click();
  await expect(results(page).getByText(/\(under 200 KB\)/)).toBeVisible({ timeout: 90_000 });
  const saved = await save(page, "Download scan-compressed.pdf");
  expect(saved.data.length).toBeLessThanOrEqual(200 * 1024);
  expect(saved.data.toString("latin1")).toMatch(/\/DCTDecode/);
  expect(pageTexts(saved.data)).toEqual(["Scan page 1", "Scan page 2"]);
});

test("compress PDF: presets work, a text-only PDF is never made larger, and a too-small target is said plainly", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/compress-pdf");
  await page.locator("#images").setInputFiles(pdf("letter.pdf", makePdf(1)));
  await expect(page.locator("#pdf-file")).toContainText("letter.pdf · 1 page");
  await page.getByRole("button", { name: "Smallest" }).click();
  await expect(page.locator("#pdf-target")).toHaveValue("");
  await expect(results(page)).toContainText("no photos or scans");
  await expect(results(page).getByRole("link")).toHaveCount(1);

  await page.locator("#images").setInputFiles(pdf("scan.pdf", makePdf(1, 800, 1130)));
  await expect(page.locator("#pdf-file")).toContainText("scan.pdf · 1 page");
  await page.locator("#pdf-target").fill("1 KB");
  await page.getByRole("button", { name: "Compress PDF" }).click();
  await expect(results(page)).toContainText("Could not get under 1 KB", { timeout: 90_000 });
  const smallest = await save(page, /Download scan-compressed\.pdf/);
  expect(pageTexts(smallest.data)).toEqual(["Scan page 1"]);
});
