import { test, expect, type Page } from "@playwright/test";
import { inflateSync } from "node:zlib";

const secret = "SECRET4321";
/** Two pages. Page 1 has the secret at the top and OPENTEXT lower down; the secret is also in the title, a bookmark, a comment, a form field and an attachment. */
function secretPdf(extra = "") {
  const text = (top: string, low: string) => `BT /F1 24 Tf 50 740 Td (${top}) Tj 0 -500 Td (${low}) Tj ET`;
  const one = text(secret, "OPENTEXT"), two = text("PAGETWO", "KEEPME");
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /Outlines 8 0 R /AcroForm << /Fields [10 0 R] >> /Names << /EmbeddedFiles << /Names [(${secret}.txt) 11 0 R] >> >> >>`,
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R /Annots [10 0 R 12 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${one.length} >>\nstream\n${one}\nendstream`, `<< /Length ${two.length} >>\nstream\n${two}\nendstream`,
    "<< /Type /Outlines /First 9 0 R /Last 9 0 R /Count 1 >>", `<< /Title (${secret} bookmark) /Parent 8 0 R /Dest [3 0 R /Fit] >>`,
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (field) /V (${secret}) /Rect [50 600 250 630] /P 3 0 R >>`,
    `<< /Type /Filespec /F (${secret}.txt) /EF << /F 13 0 R >> >>`, `<< /Type /Annot /Subtype /Text /Contents (${secret} note) /Rect [300 700 320 720] /P 3 0 R >>`,
    `<< /Type /EmbeddedFile /Length ${secret.length} >>\nstream\n${secret}\nendstream`, `<< /Title (${secret} title) >>`,
  ];
  let body = "%PDF-1.7\n"; const at = objects.map((object, i) => { const o = body.length; body += `${i + 1} 0 obj\n${object}\nendobj\n`; return o; }); const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 14 0 R ${extra} >>\nstartxref\n${xref}\n%%EOF\n`;
  return { name: "case.pdf", mimeType: "application/pdf", buffer: Buffer.from(body, "latin1") };
}
/** Everything readable in a PDF: its bytes plus every compressed stream, plain and as hex or UTF-16 strings. */
function unpacked(pdf: Buffer) {
  const raw = pdf.toString("latin1"); let all = raw;
  for (const match of raw.matchAll(/stream\r?\n/g)) { const start = match.index + match[0].length, end = raw.indexOf("endstream", start); try { all += inflateSync(pdf.subarray(start, end)).toString("latin1"); } catch { /* A picture, or not compressed. */ } }
  return all;
}
const hidden = (text: string) => [secret, Buffer.from(secret).toString("hex"), [...secret].join("\0")].filter((form) => text.toLowerCase().includes(form.toLowerCase()));
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const stage = page.locator("#redact-stage canvas"); await stage.evaluate((e) => e.scrollIntoView({ block: "start" }));
  const box = (await stage.boundingBox())!; const p = ([x, y]: [number, number]) => [box.x + x * box.width, box.y + y * box.height] as const;
  await page.mouse.move(...p(from)); await page.mouse.down(); await page.mouse.move(...p(to), { steps: 5 }); await page.mouse.up();
}
async function result(page: Page) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("region", { name: "Results" }).getByRole("link", { name: /^Download / }).click()]);
  const chunks: Buffer[] = []; for await (const c of (await file.createReadStream())!) chunks.push(c as Buffer); return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}
async function textOf(page: Page, data: Buffer) {
  await page.goto("/pdf-to-text"); await page.locator("input[type=file]").first().setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: data });
  const button = page.getByRole("button", { name: /text/i }).first(); if (await button.isVisible()) await button.click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /^Download/ }).first().click()]); const chunks: Buffer[] = []; for await (const c of (await file.createReadStream())!) chunks.push(c as Buffer); return Buffer.concat(chunks).toString("utf8");
}

test("the checker itself can see the secret in the original", () => { expect(hidden(unpacked(secretPdf().buffer)).length).toBeGreaterThan(0); });

test("a hidden word is gone from the page, the title, bookmarks, comments, form fields and attachments; other pages keep their text", async ({ page }) => {
  await page.goto("/redact-pdf");
  await page.locator("#images").setInputFiles(secretPdf());
  await expect(page.locator("#redact-stage canvas")).toBeVisible();
  const make = page.getByRole("button", { name: "Make the PDF" });
  await expect(make).toBeDisabled();
  await drag(page, [.05, .06], [.6, .16]);
  await expect(page.getByRole("button", { name: "Remove box 1" })).toBeVisible();
  await make.click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText(/check.*before you share/i);
  const saved = await result(page);
  expect(saved.name).toBe("case-hidden.pdf");
  expect(hidden(unpacked(saved.data))).toEqual([]);
  expect(saved.data.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(2);
  const text = await textOf(page, saved.data);
  expect(text).toContain("PAGETWO"); expect(text).toContain("KEEPME");
  expect(text).not.toContain(secret); expect(text).not.toContain("OPENTEXT");
});

test("the covered part is black in the picture, the rest of the page still shows, and every page can become a picture", async ({ page }) => {
  await page.goto("/redact-pdf");
  await page.locator("#images").setInputFiles(secretPdf());
  await expect(page.locator("#redact-stage canvas")).toBeVisible();
  await drag(page, [.05, .06], [.6, .16]);
  await page.getByLabel("Turn every page into a picture").check();
  await page.getByRole("button", { name: "Make the PDF" }).click();
  const saved = await result(page);
  await page.goto("/pdf-to-text"); await page.locator("input[type=file]").first().setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: saved.data });
  const read = page.getByRole("button", { name: /text/i }).first(); if (await read.isVisible()) await read.click();
  await expect(page.getByText("No page has text to copy.")).toBeVisible({ timeout: 15_000 });
  expect(hidden(unpacked(saved.data))).toEqual([]);
  await page.goto("/crop-pdf"); await page.locator("#images").setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: saved.data }); await expect(page.locator("#crop-stage canvas")).toBeVisible();
  const ink = await page.locator("#crop-stage canvas").evaluate((c: HTMLCanvasElement) => { const x = c.getContext("2d")!; const dark = (a: number, b: number, w: number, h: number) => { const { data } = x.getImageData(Math.floor(a * c.width), Math.floor(b * c.height), Math.floor(w * c.width), Math.floor(h * c.height)); let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] < 90) n++; return n / (data.length / 4); }; return { box: dark(.1, .08, .4, .06), low: dark(.08, .68, .3, .06), empty: dark(.1, .4, .5, .1) }; });
  expect(ink.box).toBeGreaterThan(.98); expect(ink.low).toBeGreaterThan(.03); expect(ink.low).toBeLessThan(.6); expect(ink.empty).toBe(0);
});

test("works from the keyboard on a phone-sized screen, page by page, and sends nothing", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/redact-pdf");
  const sent: string[] = []; page.on("request", (request) => { if (/^http/.test(request.url()) && request.method() !== "GET") sent.push(request.url()); });
  await page.locator("#images").setInputFiles(secretPdf());
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await page.getByRole("button", { name: "Add a box" }).click();
  const box = page.getByRole("button", { name: "Box 1", exact: true }); await expect(box).toBeFocused();
  const before = (await box.boundingBox())!; await page.keyboard.press("ArrowDown"); await expect.poll(async () => (await box.boundingBox())!.y).toBeGreaterThan(before.y);
  await page.getByRole("button", { name: "Previous page" }).click(); await expect(box).toBeHidden();
  await expect(page.getByText("1 box on 1 page")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(sent).toEqual([]);
});

test("a comment on a page that keeps its text makes every page a picture, and says why", async ({ page }) => {
  await page.goto("/redact-pdf");
  // The hidden word is also in a comment on page 1, which has no box here.
  await page.locator("#images").setInputFiles(secretPdf());
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await expect(page.locator("#redact-stage canvas")).toBeVisible();
  await drag(page, [.05, .06], [.6, .16]);
  await page.getByRole("button", { name: "Make the PDF" }).click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("Every page was turned into a picture");
  expect(hidden(unpacked((await result(page)).data))).toEqual([]);
});
