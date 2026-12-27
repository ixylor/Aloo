import { test, expect, type Download, type Page } from "@playwright/test";
import { inflateRawSync } from "node:zlib";
import { all, checkPackage, parseXml, readDocx, readPptx, readXlsx } from "../unit/ooxml-reader";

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

const stream = (content: string, dictionary = "") => `<< ${dictionary} /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`;

/**
 * Page 1: a bold heading, a paragraph over two lines, a table with a bold header row and Indian
 * amounts, a picture and a Hindi line (a font whose ToUnicode map gives Devanagari letters).
 * Page 2 (with `scan`): only a picture, like a scanned page.
 */
function statement(scan = false) {
  const hindi = stream([
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Hindi def /CMapType 2 def",
    "1 begincodespacerange <00> <FF> endcodespacerange",
    "4 beginbfchar <41> <092D> <42> <093E> <43> <0930> <44> <0924> endbfchar",
    "endcmap CMapName currentdict /CMap defineresource pop end end",
  ].join("\n"));
  const content = [
    "BT /F2 20 Tf 72 730 Td (Fee statement) Tj ET",
    "BT /F1 11 Tf 72 700 Td (Payments made this term are listed below. Keep this page) Tj 0 -14 Td (with your receipts.) Tj ET",
    "BT /F2 11 Tf 72 640 Td (Item) Tj 200 0 Td (Due date) Tj 150 0 Td (Amount) Tj ET",
    "BT /F1 11 Tf 72 624 Td (Tuition) Tj 200 0 Td (01-04-2026) Tj 150 0 Td (1,23,456.78) Tj ET",
    "BT /F1 11 Tf 72 608 Td (Hostel) Tj 200 0 Td (01-05-2026) Tj 150 0 Td (Rs. 45,000) Tj ET",
    "q 120 0 0 60 72 480 cm /Im1 Do Q",
    "BT /F3 12 Tf 72 440 Td <41424344> Tj ET",
  ].join("\n");
  const kids = scan ? "[3 0 R 10 0 R]" : "[3 0 R]";
  return {
    name: scan ? "scanned.pdf" : "statement.pdf", mimeType: "application/pdf", buffer: pdfOf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Kids ${kids} /Count ${scan ? 2 : 1} >>`,
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> /XObject << /Im1 7 0 R >> >> /Contents 8 0 R >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 9 0 R >>",
      stream("FF0000".repeat(9) + "0000FF".repeat(9) + ">",
        "/Type /XObject /Subtype /Image /Width 6 /Height 3 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode"),
      stream(content),
      hindi,
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im1 7 0 R >> >> /Contents 11 0 R >>",
      stream("q 612 0 0 792 0 0 cm /Im1 Do Q"),
    ]),
  };
}

async function bytes(download: Download) {
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** The files of a ZIP, read with Node's own inflate (independent of the site's ZIP writer). */
function unzip(zip: Buffer) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end).toBeGreaterThan(0);
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const files = new Map<string, Uint8Array>();
  const names: string[] = [];
  for (let index = 0; index < count; index++) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const method = zip.readUInt16LE(at + 10);
    const compressed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28), extra = zip.readUInt16LE(at + 30), comment = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + compressed);
    files.set(name, new Uint8Array(method === 8 ? inflateRawSync(data) : data));
    names.push(name);
    at += 46 + nameLength + extra + comment;
  }
  return { files, names };
}

async function convert(page: Page, button: string, name: string) {
  await page.getByRole("button", { name: button }).click();
  const link = page.getByRole("link", { name: new RegExp(`^Download ${name.replace(".", "\\.")} \\(`) });
  await expect(link).toBeVisible({ timeout: 20000 });
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toBe(name);
  return unzip(await bytes(download));
}

const wordType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";

test("PDF to Word: paragraphs, a heading, the table, the picture and Hindi come across; the engines load with the file", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/pdf-to-word");
  await expect(page.getByText("Layout is approximate: text, pictures and tables come across; exact fonts and positions don't.")).toBeVisible();
  expect(wasm).toEqual([]);
  await page.locator("#images").setInputFiles(statement());
  await expect(page.locator("#pdf-file")).toContainText("statement.pdf · 1 page");
  expect(wasm.some((url) => /\/pdfrender\.[0-9a-f]{16}\.wasm$/.test(url))).toBe(true);
  await expect(page.getByLabel("Read scanned pages too")).not.toBeChecked();
  await expect(page.getByLabel("Language of the scanned text")).toBeHidden();

  const { files, names } = await convert(page, "Make Word file", "statement.docx");
  expect(names[0]).toBe("[Content_Types].xml");
  checkPackage(files, wordType);
  const read = readDocx(files);
  expect(read.paragraphs.filter((text) => text)).toEqual([
    "Fee statement", "Payments made this term are listed below. Keep this page with your receipts.", "भारत",
  ]);
  expect(read.tables).toEqual([[["Item", "Due date", "Amount"], ["Tuition", "01-04-2026", "1,23,456.78"], ["Hostel", "01-05-2026", "Rs. 45,000"]]]);
  expect(read.pictures).toEqual(["word/media/image1.jpeg"]);
  const picture = files.get("word/media/image1.jpeg")!;
  expect([picture[0], picture[1]]).toEqual([0xff, 0xd8]);
  expect(all(read.document, "w:pStyle").map((style) => style.attributes["w:val"])).toEqual(["Heading1"]);
  expect(wasm.some((url) => /\/archive\.[0-9a-f]{16}\.wasm$/.test(url))).toBe(true);
  // Scanned pages are read only when asked: the text reader was not loaded.
  expect(wasm.some((url) => /\/ocr\./.test(url))).toBe(false);
  await expect(page.locator("#office-summary")).toContainText("Made from 1 page");
  await expect(page.locator("#office-summary")).toContainText("1 table found. 1 picture.");

  await page.getByLabel(/Keep the page look/).check();
  const look = await convert(page, "Make Word file", "statement.docx");
  checkPackage(look.files, wordType);
  const document = readDocx(look.files);
  expect(all(document.document, "wp:anchor").length).toBe(1);
  expect(document.pictures).toEqual(["word/media/image1.jpeg"]);
  expect(document.paragraphs.join("\n")).toContain("Fee statement");
  expect(document.paragraphs.join("\n")).toContain("Tuition\t01-04-2026\t1,23,456.78");
});

test("PDF to Excel: the table goes into a sheet with amounts as numbers; a scanned page is offered reading", async ({ page }) => {
  await page.goto("/pdf-to-excel");
  await page.locator("#images").setInputFiles(statement(true));
  await expect(page.locator("#pdf-file")).toContainText("scanned.pdf · 2 pages");
  // One page has no text: reading scanned pages is on, with the download size stated.
  await expect(page.getByLabel("Read scanned pages too")).toBeChecked();
  await expect(page.getByText(/1 page looks scanned. They will be read/)).toBeVisible();
  await expect(page.locator("#office-notice")).toContainText(/downloads about [\d.]+ MB/);
  await page.getByLabel("Read scanned pages too").uncheck();
  await expect(page.locator("#office-notice")).toBeHidden();

  const { files } = await convert(page, "Make Excel file", "scanned.xlsx");
  checkPackage(files, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml");
  const sheets = readXlsx(files);
  expect(sheets.map((sheet) => sheet.name)).toEqual(["Page 1", "Page 2"]);
  expect(sheets[0].rows).toContainEqual(["Item", "Due date", "Amount"]);
  expect(sheets[0].rows).toContainEqual(["Tuition", "01-04-2026", {
    value: 123456.78, format: "[>=10000000]##\\,##\\,##\\,##0.00;[>=100000]##\\,##\\,##0.00;##,##0.00",
  }]);
  expect(sheets[0].rows).toContainEqual(["Hostel", "01-05-2026", { value: 45000, format: '"₹"#,##0' }]);
  expect(sheets[0].rows).toContainEqual(["भारत"]);
  expect(sheets[1].rows[0][0]).toMatch(/^Page 2 has no text/);
  await expect(page.locator("#office-summary")).toContainText("Page 2 had no text (scans)");
});

test("PDF to PowerPoint: one slide per page, the page as a picture with its words behind it", async ({ page }) => {
  await page.goto("/pdf-to-powerpoint");
  await page.locator("#images").setInputFiles(statement());
  await expect(page.locator("#pdf-file")).toContainText("statement.pdf · 1 page");
  const wide = await convert(page, "Make PowerPoint file", "statement.pptx");
  checkPackage(wide.files, "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml");
  const deck = readPptx(wide.files);
  expect([deck.width, deck.height]).toEqual([12192000, 6858000]);
  expect(deck.slides.length).toBe(1);
  expect(deck.slides[0].order).toEqual(["p:nvGrpSpPr", "p:grpSpPr", "p:sp", "p:pic"]);
  expect(deck.slides[0].pictures).toEqual(["ppt/media/image1.jpeg"]);
  expect(deck.slides[0].text).toContain("Fee statement");
  expect(deck.slides[0].text).toContain("भारत");
  // The page picture keeps the page's shape inside the wide slide.
  const xfrm = all(parseXml(new TextDecoder().decode(wide.files.get("ppt/slides/slide1.xml")!)), "a:ext").at(-1)!.attributes;
  expect(Number(xfrm.cy)).toBe(6858000);
  expect(Number(xfrm.cx) / Number(xfrm.cy)).toBeCloseTo(612 / 792, 2);

  await page.getByLabel("Slides the shape of the pages").check();
  const own = readPptx((await convert(page, "Make PowerPoint file", "statement.pptx")).files);
  expect([own.width, own.height]).toEqual([612 * 12700, 792 * 12700]);
});

test("PDF to Excel: a locked PDF asks for its password, says when it is wrong, and never shows it", async ({ page }) => {
  await page.goto("/protect-pdf");
  await page.locator("#images").setInputFiles(statement());
  await page.getByLabel("Password", { exact: true }).fill("ASHA1990");
  await page.getByLabel("Type it again").fill("ASHA1990");
  await page.getByRole("button", { name: "Protect PDF" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /^Download/ }).first().click()]);
  const locked = { name: "locked.pdf", mimeType: "application/pdf", buffer: await bytes(download) };

  await page.goto("/pdf-to-excel");
  await page.locator("#images").setInputFiles(locked);
  await expect(page.locator("#pdf-file")).toContainText("locked.pdf · locked with a password");
  await expect(page.getByRole("button", { name: "Make Excel file" })).toBeDisabled();
  const password = page.getByLabel("Password of this PDF");
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute("type", "password");
  await password.fill("asha1990");
  await page.getByRole("button", { name: "Use this password" }).click();
  await expect(page.getByText(/password is not right/i)).toBeVisible();
  await expect(page.locator("body")).not.toContainText("asha1990");
  await password.fill("ASHA1990");
  await page.keyboard.press("Enter");
  await expect(page.locator("#pdf-file")).toContainText("locked with a password · 1 page");
  await expect(password).toBeHidden();
  await expect(password).toHaveValue("");
  const { files } = await convert(page, "Make Excel file", "locked.xlsx");
  expect(readXlsx(files)[0].rows).toContainEqual(["Item", "Due date", "Amount"]);
  await expect(page.locator("body")).not.toContainText("ASHA1990");
});
