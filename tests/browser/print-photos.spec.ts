import { test, expect, type Page } from "@playwright/test";

const flat = async (page: Page, name: string, color: string, width = 900, height = 600) => {
  const b64 = await page.evaluate(async ({ color, width, height }) => {
    const canvas = new OffscreenCanvas(width, height), c = canvas.getContext("2d")!; c.fillStyle = color; c.fillRect(0, 0, width, height);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer()); let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, { color, width, height });
  return { name, mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
};
async function save(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name }).click()]);
  const chunks: Buffer[] = []; for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}
/** Share of the sheet covered by red and blue. */
const cover = (page: Page, data: Buffer) => page.evaluate(async (b64) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))])), { width, height } = bitmap;
  const c = new OffscreenCanvas(width, height).getContext("2d")!; c.drawImage(bitmap, 0, 0); const d = c.getImageData(0, 0, width, height).data; let red = 0, blue = 0;
  for (let i = 0; i < d.length; i += 4) { if (d[i] > 180 && d[i + 2] < 90) red++; if (d[i + 2] > 180 && d[i] < 90) blue++; }
  return { width, height, red: red / (width * height), blue: blue / (width * height) };
}, data.toString("base64"));
const input = (page: Page) => page.locator("input[type=file]").first();

test("several photos on one A4 page, with copies, as JPG, PDF and a printout at true size", async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { (window as unknown as { printed: number }).printed = 1; }; });
  await page.goto("/print-photos");
  await input(page).setInputFiles([await flat(page, "red.png", "#dc1e1e"), await flat(page, "blue.png", "#1e1edc", 600, 900)]);
  await page.getByRole("combobox", { name: "Photos on each page" }).selectOption("4");
  await expect(page.getByText("2 photos on 1 page")).toBeVisible();
  await page.getByLabel("Copies of red.png").fill("3");
  await expect(page.getByText("4 photos on 1 page")).toBeVisible();
  const jpg = await save(page, "Download JPG");
  expect(jpg.name).toBe("photos.jpg");
  const seen = await cover(page, jpg.data);
  expect([seen.width, seen.height]).toEqual([2480, 3508]);
  expect(seen.red / seen.blue).toBeCloseTo(3, 1);
  expect(seen.red + seen.blue).toBeGreaterThan(.55);
  await page.getByRole("combobox", { name: "Fit" }).selectOption("fill");
  await expect.poll(async () => { const { red, blue } = await cover(page, (await save(page, "Download JPG")).data); return red + blue; }).toBeGreaterThan(.88);
  await page.getByLabel("Black and white").check();
  await expect.poll(async () => { const { red, blue } = await cover(page, (await save(page, "Download JPG")).data); return red + blue; }).toBe(0);
  await page.getByLabel("Black and white").uncheck();
  await expect(page.getByText("4 photos on 1 page")).toBeVisible();
  const pdf = await save(page, "Download PDF");
  expect(pdf.name).toBe("photos.pdf");
  await page.getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: number }).printed)).toBe(1);
  await page.emulateMedia({ media: "print" });
  const printout = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  expect([...printout.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/g)].map((m) => [Math.round(Number(m[1])), Math.round(Number(m[2]))])).toEqual([[595, 842]]);
});

test("an exact photo size, more pages, broken files and a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/print-photos");
  await input(page).setInputFiles([await flat(page, "a-very-long-name-from-a-phone-camera-2026-12-27.png", "#dc1e1e"), { name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") }]);
  await expect(page.getByText(/bad\.jpg.*could not be opened/i)).toBeVisible();
  await page.getByRole("combobox", { name: "Photos on each page" }).selectOption("size");
  await page.getByRole("combobox", { name: "Photo size" }).selectOption("4x6");
  await page.getByLabel(/^Copies of a-very/).fill("3");
  await expect(page.getByText("3 photos on 2 pages")).toBeVisible();
  expect((await save(page, "Download JPG")).name).toBe("photos.zip");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("combobox", { name: "Photo size" }).selectOption("own");
  await page.getByLabel("Photo width (mm)").fill("900");
  await expect(page.getByText(/does not fit on this paper/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: /^Remove a-very/ }).click();
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeHidden();
});
