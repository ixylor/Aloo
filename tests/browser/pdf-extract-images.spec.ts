import { test, expect, type Page } from "@playwright/test";

const hex = (bytes: number[]) => bytes.map((b) => b.toString(16).padStart(2, "0")).join("") + ">";
const image = (dict: string, data: string) =>
  `<< /Type /XObject /Subtype /Image ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;

/** A PDF with a 20 × 20 RGB picture with a soft mask, a 30 × 20 gray picture, a 4 × 4 dot and a CMYK picture. */
function picturesPdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /Im1 5 0 R /Im2 7 0 R >> >> >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /Im1 8 0 R /Im2 9 0 R >> >> >>",
    image("/Width 20 /Height 20 /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask 6 0 R /Filter /ASCIIHexDecode",
      hex(Array.from({ length: 1200 }, (_, i) => (i * 3) & 255))),
    image("/Width 20 /Height 20 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode",
      hex(Array.from({ length: 400 }, (_, i) => (i % 20 < 10 ? 0 : 255)))),
    image("/Width 30 /Height 20 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode", hex(new Array(600).fill(128))),
    image("/Width 4 /Height 4 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode", hex(new Array(16).fill(0))),
    image("/Width 20 /Height 20 /ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /ASCIIHexDecode", hex(new Array(1600).fill(9))),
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
  return { name: "photos.pdf", mimeType: "application/pdf", buffer: Buffer.from(body, "latin1") };
}

const results = (page: Page) => page.getByRole("region", { name: "Results" });

async function save(page: Page, name: string) {
  const [download] = await Promise.all([page.waitForEvent("download"), results(page).getByRole("link", { name }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

test("save pictures: one ZIP, tiny pictures left out, unreadable ones named plainly", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/pdf-extract-images");
  expect(wasm).toEqual([]);
  await page.locator("#images").setInputFiles(picturesPdf());
  await expect(page.locator("#pdf-file")).toContainText("photos.pdf · 2 pages");
  await page.getByRole("button", { name: "Save pictures" }).click();
  await expect(results(page)).toContainText("1 picture under 16 pixels was left out.");
  await expect(results(page)).toContainText("1 picture was skipped: 1 in print colours (CMYK), which can't be converted here yet (page 2).");
  const zip = await save(page, "Download photos-pictures.zip");
  const names = [...zip.toString("latin1").matchAll(/PK\x01\x02[\s\S]{42}([\w.-]+\.png)/g)].map((match) => match[1]);
  expect(names).toEqual(["photos-page-1-1.png", "photos-page-1-2.png"]);
});

test("save pictures: separate files, tiny ones included when asked; a see-through picture keeps its transparency", async ({ page }) => {
  await page.goto("/pdf-extract-images");
  await page.locator("#images").setInputFiles(picturesPdf());
  await expect(page.locator("#pdf-file")).toContainText("2 pages");
  await page.getByLabel(/Include tiny pictures/).check();
  await page.getByLabel("Save as").selectOption("files");
  await page.getByRole("button", { name: "Save pictures" }).click();
  await expect(results(page).getByRole("link")).toHaveCount(3);
  await expect(results(page)).toContainText("photos-page-2-1.png");
  const png = await save(page, "Download photos-page-1-1.png");
  // Read it back in the browser: left half clear, right half solid.
  const alpha = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }), { premultiplyAlpha: "none" });
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    return [bitmap.width, data[3], data[(5 * 20 + 15) * 4 + 3]];
  }, png.toString("base64"));
  expect(alpha).toEqual([20, 0, 255]);
});
