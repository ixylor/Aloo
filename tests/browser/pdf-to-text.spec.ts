import { test, expect, type Download } from "@playwright/test";

/** A PDF from numbered objects (1 is the catalog). */
function pdfOf(objects: string[]) {
  let text = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => {
    const at = Buffer.byteLength(text, "latin1");
    text += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const start = Buffer.byteLength(text, "latin1");
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(text, "latin1");
}

const stream = (content: string) => `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`;

/** Page 1: a paragraph over two lines, a second paragraph, and Hindi (a font whose ToUnicode map
 *  gives Devanagari letters). Page 2: only a filled square, like a scan. */
function notice() {
  const hindi = stream([
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Hindi def /CMapType 2 def",
    "1 begincodespacerange <00> <FF> endcodespacerange",
    "4 beginbfchar <41> <092D> <42> <093E> <43> <0930> <44> <0924> endbfchar",
    "endcmap CMapName currentdict /CMap defineresource pop end end",
  ].join("\n"));
  const content = [
    "BT /F1 12 Tf 72 700 Td (Forms must be submitted be-) Tj 0 -14 Td (fore the last date.) Tj",
    "0 -30 Td (Late forms are not taken.) Tj ET",
    "BT /F2 12 Tf 72 600 Td <41424344> Tj ET",
  ].join("\n");
  return {
    name: "notice.pdf", mimeType: "application/pdf", buffer: pdfOf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R 7 0 R] /Count 2 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 9 0 R >>",
      stream(content),
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 8 0 R >>",
      stream("0 0 1 rg 50 50 300 300 re f"),
      hindi,
    ]),
  };
}

async function bytes(download: Download) {
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

test("PDF to text: plain text and Markdown, Hindi as Unicode, a note for a scanned page; the engine loads with the file", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/pdf-to-text");
  expect(wasm).toEqual([]);
  await page.locator("#images").setInputFiles(notice());
  await expect(page.locator("#pdf-file")).toContainText("notice.pdf · 2 pages");
  expect(wasm.some((url) => /\/pdfrender\.[0-9a-f]{16}\.wasm$/.test(url))).toBe(true);

  await page.getByRole("button", { name: "Get the text" }).click();
  const text = page.getByRole("textbox", { name: "Text from the PDF" });
  await expect(text).toHaveValue("Forms must be submitted be-\nfore the last date.\nLate forms are not taken.\nभारत\n");
  await expect(page.getByRole("list", { name: "Pages without text" })).toHaveText("Page 2 has no text (it may be a scan). Use OCR PDF to read it.");
  await expect(page.getByRole("link", { name: "Open OCR PDF" })).toHaveAttribute("href", "/ocr-pdf");
  await expect(page.getByRole("status").filter({ hasText: "Read 2 pages" })).toBeVisible();
  const [plain] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download notice.txt" }).click()]);
  expect((await bytes(plain)).toString("utf8")).toBe("Forms must be submitted be-\nfore the last date.\nLate forms are not taken.\nभारत\n");

  await page.getByLabel(/Paragraphs with page marks/).check();
  await expect(text).toHaveValue("--- Page 1 ---\n\nForms must be submitted before the last date.\n\nLate forms are not taken.\n\nभारत\n\n--- Page 2 ---\n");
  const [markdown] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download notice.md" }).click()]);
  expect(markdown.suggestedFilename()).toBe("notice.md");
});

test("PDF to text: a locked PDF asks for its password, says when it is wrong, and never shows it", async ({ page }) => {
  await page.goto("/protect-pdf");
  await page.locator("#images").setInputFiles(notice());
  await page.getByLabel("Password", { exact: true }).fill("ASHA1990");
  await page.getByLabel("Type it again").fill("ASHA1990");
  await page.getByRole("button", { name: "Protect PDF" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /^Download/ }).first().click()]);
  const locked = { name: "locked.pdf", mimeType: "application/pdf", buffer: await bytes(download) };

  await page.goto("/pdf-to-text");
  await page.locator("#images").setInputFiles(locked);
  await expect(page.locator("#pdf-file")).toContainText("locked.pdf · locked with a password");
  await expect(page.getByRole("button", { name: "Get the text" })).toBeDisabled();
  const password = page.getByLabel("Password of this PDF");
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute("type", "password");
  await password.fill("asha1990");
  await page.getByRole("button", { name: "Open PDF" }).click();
  await expect(page.getByText(/password is not right/i)).toBeVisible();
  await expect(page.locator("body")).not.toContainText("asha1990");
  await password.fill("ASHA1990");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Text from the PDF" })).toHaveValue(/^Forms must be submitted/);
  await expect(password).toBeHidden();
  await expect(password).toHaveValue("");
});
