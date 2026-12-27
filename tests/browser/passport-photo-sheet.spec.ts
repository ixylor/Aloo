import { test, expect, type Page } from "@playwright/test";
import { makeImage } from "./helpers";

const flat = async (page: Page, color: string, name: string) => {
  const b64 = await page.evaluate(async (color) => {
    const canvas = new OffscreenCanvas(700, 900), context = canvas.getContext("2d")!;
    context.fillStyle = color; context.fillRect(0, 0, 700, 900);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, color);
  return { name, mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
};
async function save(page: Page, name: RegExp) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name }).or(page.getByRole("link", { name })).first().click()]);
  const chunks: Buffer[] = []; for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}
/** Size of a saved sheet and the colour in the middle of each photo place (mm, from the sheet's top left). */
function sheet(page: Page, data: Buffer, places: [number, number][]) {
  return page.evaluate(async ({ b64, places }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))]));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const name = ([r, g, b]: Uint8ClampedArray) => r > 180 && g < 80 && b < 80 ? "red" : b > 180 && r < 80 && g < 80 ? "blue" : r > 240 && g > 240 && b > 240 ? "white" : "other";
    return { width: bitmap.width, height: bitmap.height,
      colors: places.map(([x, y]) => name(context.getImageData(Math.round(x / 25.4 * 300), Math.round(y / 25.4 * 300), 1, 1).data)) };
  }, { b64: data.toString("base64"), places });
}
const input = (page: Page) => page.locator("input[type=file]").first();
/** Middles of the 4 × 2 passport photos on a 4x6 sheet, 2 mm apart and centred. */
const places: [number, number][] = [0, 1].flatMap((row) => [0, 1, 2, 3].map((column): [number, number] =>
  [(152.4 - 146) / 2 + column * 37 + 17.5, (101.6 - 92) / 2 + row * 47 + 22.5]));

test("one photo fills a 4x6 sheet with 8 true-size passport photos, as JPG and PDF", async ({ page }) => {
  await page.goto("/passport-photo-sheet");
  await input(page).setInputFiles(await flat(page, "#dc1e1e", "ravi.png"));
  await expect(page.getByRole("combobox", { name: "Photo size" })).toHaveValue("passport");
  await expect(page.getByRole("combobox", { name: "Paper" })).toHaveValue("4x6");
  await expect(page.getByText("8 photos on 1 sheet")).toBeVisible();
  const jpg = await save(page, /download jpg/i);
  expect(jpg.name).toBe("photo-sheet.jpg");
  // JFIF header saying 300 dots per inch.
  expect(jpg.data.subarray(6, 10).toString()).toBe("JFIF");
  expect([jpg.data[13], jpg.data.readUInt16BE(14), jpg.data.readUInt16BE(16)]).toEqual([1, 300, 300]);
  expect(await sheet(page, jpg.data, [...places, [1, 1], [76.2, 50]])).toEqual({
    width: 1800, height: 1200, colors: [...Array(8).fill("red"), "white", "white"],
  });
  const pdf = await save(page, /download pdf/i);
  expect(pdf.name).toBe("photo-sheet.pdf");
  expect(pdf.data.subarray(0, 5).toString()).toBe("%PDF-");
  const box = pdf.data.toString("latin1").match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/)!;
  expect([Math.round(Number(box[1])), Math.round(Number(box[2]))]).toEqual([432, 288]);
});

test("A4, the number of copies, and own sizes", async ({ page }) => {
  await page.goto("/passport-photo-sheet");
  await input(page).setInputFiles({ name: "a.jpg", mimeType: "image/jpeg", buffer: await makeImage(page, 900, 1200) });
  await page.getByRole("combobox", { name: "Paper" }).selectOption("a4");
  await expect(page.getByText("30 photos on 1 sheet")).toBeVisible();
  await page.getByLabel(/^Copies/).fill("12");
  await expect(page.getByText("12 photos on 1 sheet")).toBeVisible();
  await page.getByLabel(/^Copies/).fill("31");
  await expect(page.getByText("31 photos on 2 sheets")).toBeVisible();
  await page.getByRole("combobox", { name: "Photo size" }).selectOption("own");
  await page.getByLabel("Photo width (mm)").fill("500");
  await expect(page.getByText(/does not fit on this paper/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Print" })).toBeDisabled();
});

test("two people share one sheet, and one can be taken off", async ({ page }) => {
  await page.goto("/passport-photo-sheet");
  await input(page).setInputFiles([await flat(page, "#dc1e1e", "ravi.png"), await flat(page, "#1e1edc", "sita.png")]);
  await expect(page.getByText("8 photos on 1 sheet")).toBeVisible();
  expect((await sheet(page, (await save(page, /download jpg/i)).data, places)).colors).toEqual([...Array(4).fill("red"), ...Array(4).fill("blue")]);
  await page.getByLabel("Copies of ravi.png").fill("2");
  await page.getByLabel("Copies of sita.png").fill("3");
  await expect(page.getByText("5 photos on 1 sheet")).toBeVisible();
  expect((await sheet(page, (await save(page, /download jpg/i)).data, places)).colors).toEqual(["red", "red", "blue", "blue", "blue", "white", "white", "white"]);
  await page.getByRole("button", { name: "Remove ravi.png" }).click();
  await expect(page.getByText("3 photos on 1 sheet")).toBeVisible();
});

test("name and date go on the photo, inside its true size", async ({ page }) => {
  await page.goto("/passport-photo-sheet");
  await input(page).setInputFiles(await flat(page, "#dc1e1e", "ravi.png"));
  await page.getByLabel("Name on photo").fill("RAVI KUMAR");
  await page.getByLabel("Date on photo").fill("27-12-2026");
  await expect(page.getByText("8 photos on 1 sheet")).toBeVisible();
  const [x, y] = places[0];
  // A white strip near the bottom of the first photo; the face area is untouched.
  const { colors } = await sheet(page, (await save(page, /download jpg/i)).data, [[x, y - 10], [x - 16.5, y + 21.5]]);
  expect(colors).toEqual(["red", "white"]);
});

test("printing uses only the sheet, at its true size, and says to print at 100%", async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { (window as unknown as { printed: number }).printed = 1; }; });
  await page.goto("/passport-photo-sheet");
  await input(page).setInputFiles(await flat(page, "#dc1e1e", "ravi.png"));
  await expect(page.getByText(/actual size|100%/i).first()).toBeVisible();
  await page.getByRole("button", { name: "Print" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: number }).printed)).toBe(1);
  await page.emulateMedia({ media: "print" });
  const printed = page.locator("[data-print-sheet]");
  await expect(printed).toHaveCount(1);
  const box = (await printed.boundingBox())!;
  expect(Math.round(box.width)).toBe(576);
  expect(Math.round(box.height)).toBe(384);
  await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
  // What the printer gets: one page of exactly 6 x 4 inches (432 x 288 points).
  const printout = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  const boxes = [...printout.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/g)].map((match) => [Math.round(Number(match[1])), Math.round(Number(match[2]))]);
  expect(boxes).toEqual([[432, 288]]);
});

test("a broken file says so, and the page fits a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/passport-photo-sheet");
  await input(page).setInputFiles([await flat(page, "#dc1e1e", "a-very-long-file-name-from-a-phone-camera.png"), { name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") }]);
  await expect(page.getByText(/bad\.jpg.*could not be opened/i)).toBeVisible();
  await expect(page.getByText("8 photos on 1 sheet")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
