import { inflateSync } from "node:zlib";
import { test, expect, type Page } from "@playwright/test";

/** Everything the PDF's compressed parts say, unpacked. */
function unpacked(data: Buffer) {
  const parts: string[] = [];
  for (let at = data.indexOf("stream\n"); at >= 0; at = data.indexOf("stream\n", at + 7)) {
    try { parts.push(inflateSync(data.subarray(at + 7)).toString("latin1")); } catch { /* not a compressed part */ }
  }
  return parts.join("\n");
}

/** Two A4 pages; page 1 says FORMTEXT. */
function formPdf() {
  const text = "BT /F1 20 Tf 60 760 Td (FORMTEXT) Tj ET", objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [4 0 R 5 0 R] /Count 2 >>", `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents 3 0 R >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>"];
  let body = "%PDF-1.7\n"; const at = objects.map((o, i) => { const n = body.length; body += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; }); const xref = body.length;
  body += `xref\n0 6\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return { name: "form.pdf", mimeType: "application/pdf", buffer: Buffer.from(body, "latin1") };
}
const open = async (page: Page) => { await page.goto("/sign-pdf"); await page.locator("#images").setInputFiles(formPdf()); await expect(page.locator("#sign-stage canvas")).toBeVisible(); };
async function drawSignature(page: Page) {
  const pad = page.getByRole("img", { name: "Draw your signature here" }); await pad.evaluate((e) => e.scrollIntoView({ block: "center" })); const b = (await pad.boundingBox())!;
  await page.mouse.move(b.x + b.width * .2, b.y + b.height * .5); await page.mouse.down(); for (const [x, y] of [[.4, .2], [.5, .8], [.8, .4]]) await page.mouse.move(b.x + b.width * x, b.y + b.height * y, { steps: 4 }); await page.mouse.up();
}
async function make(page: Page) {
  await page.getByRole("button", { name: "Make the PDF" }).click();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("region", { name: "Results" }).getByRole("link", { name: /^Download / }).click()]);
  const chunks: Buffer[] = []; for await (const c of (await file.createReadStream())!) chunks.push(c as Buffer); return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}
/** Dark share of a box of page 1, drawn again by another tool. */
async function dark(page: Page, data: Buffer, [x, y, w, h]: [number, number, number, number]) {
  await page.goto("/crop-pdf"); await page.locator("#images").setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: data }); await expect(page.locator("#crop-stage canvas")).toBeVisible();
  return page.locator("#crop-stage canvas").evaluate((c: HTMLCanvasElement, [x, y, w, h]) => { const { data } = c.getContext("2d")!.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), Math.floor(w * c.width), Math.floor(h * c.height)); let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i] < 140) n++; return n / (data.length / 4); }, [x, y, w, h]);
}

test("draw a signature, put it on the page, move it, and get a PDF whose own text is untouched", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("button", { name: "Make the PDF" })).toBeDisabled();
  await page.getByRole("button", { name: "Draw a signature" }).click();
  await drawSignature(page);
  await page.getByRole("button", { name: "Put it on the page" }).click();
  const mark = page.getByRole("button", { name: "Signature 1", exact: true });
  await expect(mark).toBeFocused();
  const stage = (await page.locator("#sign-stage canvas").boundingBox())!, before = (await mark.boundingBox())!;
  await page.keyboard.press("ArrowDown"); await expect.poll(async () => (await mark.boundingBox())!.y).toBeGreaterThan(before.y);
  const now = (await mark.boundingBox())!, again = (await page.locator("#sign-stage canvas").boundingBox())!;
  const place: [number, number, number, number] = [(now.x - again.x) / again.width, (now.y - again.y) / again.height, now.width / again.width, now.height / again.height];
  expect(stage.width).toBeGreaterThan(200);
  const saved = await make(page);
  expect(saved.name).toBe("form-signed.pdf");
  expect(unpacked(saved.data)).toContain("(FORMTEXT) Tj");
  await expect(page.getByText(/not a digital signature/i)).toBeVisible();
  expect(await dark(page, saved.data, place)).toBeGreaterThan(.004);
  expect(await dark(page, saved.data, [.1, .85, .8, .1])).toBe(0);
});

test("type a name in Hindi, a date and a tick on a phone-sized screen; nothing is stored or sent", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page);
  const sent: string[] = []; page.on("request", (request) => { if (/^http/.test(request.url()) && request.method() !== "GET") sent.push(request.url()); });
  await page.getByRole("button", { name: "Add text" }).click();
  await page.getByLabel("Words", { exact: true }).fill("आशा शर्मा");
  await page.getByRole("button", { name: "Add the date" }).click();
  await expect(page.getByLabel("Words", { exact: true })).toHaveValue(/^\d\d\/\d\d\/\d{4}$/);
  await page.getByRole("button", { name: "Add a tick" }).click();
  await expect(page.getByText("3 marks on 1 page")).toBeVisible();
  await page.keyboard.press("Delete");
  await expect(page.getByText("2 marks on 1 page")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const saved = await make(page);
  expect(saved.data.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(2);
  expect(sent).toEqual([]);
  expect(await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, await indexedDB.databases()]))).not.toMatch(/data:image|आशा/);
});

test("a signature photo: white paper around the ink becomes see-through", async ({ page }) => {
  await open(page);
  const photo = Buffer.from(await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 400; c.height = 200; const x = c.getContext("2d")!; x.fillStyle = "#f4f2ee"; x.fillRect(0, 0, 400, 200); x.strokeStyle = "#123"; x.lineWidth = 8; x.beginPath(); x.moveTo(40, 150); x.lineTo(180, 40); x.lineTo(360, 120); x.stroke(); return c.toDataURL("image/png").split(",")[1]; }), "base64");
  await page.getByLabel("Add a signature picture").setInputFiles({ name: "sign.png", mimeType: "image/png", buffer: photo });
  await expect(page.getByRole("button", { name: "Signature 1", exact: true })).toBeVisible();
  const saved = await make(page);
  expect(saved.data.toString("latin1")).toMatch(/\/SMask/);
});

test("a PDF added on the homepage comes along", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Add a file").setInputFiles(formPdf());
  await page.locator('#matches a[href="/sign-pdf"], #matches a[href="/sign-pdf/"]').first().click();
  await expect(page.locator("#sign-stage canvas")).toBeVisible();
});
