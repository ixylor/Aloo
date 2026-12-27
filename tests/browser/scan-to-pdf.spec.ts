import { test, expect, type Page } from "@playwright/test";

/** A phone photo of a page lying at an angle on a dark table. */
const photo = async (page: Page, name: string, mark = "#c81e1e", fills = false) => {
  const b64 = await page.evaluate(async ({ mark, fills }) => {
    const canvas = new OffscreenCanvas(900, 1200), c = canvas.getContext("2d")!;
    c.fillStyle = "#4a3c30"; c.fillRect(0, 0, 900, 1200);
    c.beginPath(); if (fills) c.rect(0, 0, 900, 1200); else { c.moveTo(170, 130); c.lineTo(760, 180); c.lineTo(720, 1080); c.lineTo(120, 1000); } c.closePath();
    const shade = c.createLinearGradient(0, 0, 900, 0); shade.addColorStop(0, "#f0eee8"); shade.addColorStop(1, "#b9b6ae"); c.fillStyle = shade; c.fill(); c.clip();
    c.fillStyle = "#26262c"; for (let y = 300; y < 900; y += 40) c.fillRect(220, y, 420, 9);
    c.fillStyle = mark; c.fillRect(400, 640, 90, 60);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: .9 })).arrayBuffer());
    let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, { mark, fills });
  return { name, mimeType: "image/jpeg", buffer: Buffer.from(b64, "base64") };
};
async function save(page: Page) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download PDF" }).click()]);
  const chunks: Buffer[] = []; for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}
const boxes = (pdf: Buffer) => [...pdf.toString("latin1").matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/g)].map((m) => [Math.round(Number(m[1])), Math.round(Number(m[2]))]);
/** Corner and centre colours of the JPG pictures inside the PDF. */
const pictures = (page: Page, pdf: Buffer) => page.evaluate(async (b64) => {
  const bytes = Uint8Array.from(atob(b64), (char) => char.charCodeAt(0)), found: string[][] = [];
  for (let i = 0; i < bytes.length - 3; i++) {
    if (bytes[i] !== 0xff || bytes[i + 1] !== 0xd8 || bytes[i + 2] !== 0xff) continue;
    const bitmap = await createImageBitmap(new Blob([bytes.slice(i)], { type: "image/jpeg" })).catch(() => null); if (!bitmap) continue;
    const { width: w, height: h } = bitmap, c = new OffscreenCanvas(w, h).getContext("2d")!; c.drawImage(bitmap, 0, 0);
    const at = (x: number, y: number) => { const [r, g, b] = c.getImageData(Math.floor(x * w), Math.floor(y * h), 1, 1).data; return Math.min(r, g, b) > 238 ? "white" : r > g + 70 && r > b + 70 ? "red" : b > r + 70 ? "blue" : Math.max(r, g, b) < 100 ? "dark" : "other"; };
    const spots = new Set<string>(); for (let x = .3; x < .75; x += .01) for (let y = .4; y < .7; y += .01) spots.add(at(x, y));
    found.push([at(.03, .03), at(.97, .03), at(.97, .97), at(.03, .97), spots.has("red") ? "has red" : spots.has("blue") ? "has blue" : "no colour"]);
  }
  return found;
}, pdf.toString("base64"));
const input = (page: Page) => page.getByLabel("Choose photos").first();

test("photos of pages become a clean A4 PDF: page found, straightened, whitened", async ({ page }) => {
  await page.goto("/scan-to-pdf");
  await input(page).setInputFiles([await photo(page, "one.jpg"), await photo(page, "two.jpg", "#1e1ec8")]);
  await expect(page.getByText("2 pages")).toBeVisible();
  await page.getByTestId("action").click();
  const pdf = await save(page);
  expect(pdf.name).toBe("scan.pdf");
  expect(boxes(pdf.data)).toEqual([[595, 842], [595, 842]]);
  // White right into every corner: the table is gone and the shadow too. The coloured stamps stay, in order.
  expect(await pictures(page, pdf.data)).toEqual([["white", "white", "white", "white", "has red"], ["white", "white", "white", "white", "has blue"]]);

  await page.getByRole("button", { name: "Move two.jpg up" }).click();
  await page.getByTestId("action").click();
  await expect.poll(async () => (await pictures(page, (await save(page)).data)).map((spots) => spots[4])).toEqual(["has blue", "has red"]);
  await page.getByRole("button", { name: "Remove two.jpg" }).click();
  await expect(page.getByText("1 page", { exact: true })).toBeVisible();
  await page.getByTestId("action").click();
  expect(boxes((await save(page)).data)).toHaveLength(1);
});

test("looks, corners by hand, and a KB limit for the whole PDF", async ({ page }) => {
  await page.goto("/scan-to-pdf");
  await input(page).setInputFiles(await photo(page, "one.jpg"));
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible();
  await page.getByRole("combobox", { name: "Look" }).selectOption("bw");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await pictures(page, (await save(page)).data))[0][4]).toBe("no colour");
  await page.getByLabel("Largest PDF size (KB)").fill("40");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await save(page)).data.length).toBeLessThanOrEqual(40_000);
  await page.getByRole("button", { name: "Adjust one.jpg" }).click();
  await page.getByRole("button", { name: "Use the whole photo" }).click();
  await page.getByRole("button", { name: "Top left corner" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible();
  await page.getByLabel("Largest PDF size (KB)").fill("1");
  await page.getByTestId("action").click();
  await expect(page.getByText(/could not be made this small/i)).toBeVisible();
  await expect(page.getByRole("link", { name: "Download PDF" })).toHaveCount(0);
});

test("a page that fills the photo is kept whole, broken files are named, and it fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/scan-to-pdf");
  // Phones can open the camera straight from this button; no camera permission is asked for.
  await expect(page.locator("input[type=file][capture=environment]")).toHaveCount(1);
  await input(page).setInputFiles([await photo(page, "a-very-long-name-from-a-phone-camera-2026-12-27-0830.jpg", "#c81e1e", true), { name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") }]);
  await expect(page.getByText(/bad\.jpg.*could not be opened/i)).toBeVisible();
  await expect(page.getByText(/page edges were not found/i)).toBeVisible();
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: "Download PDF" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("no thin line of the table is left along the edges of a tilted page", async ({ page }) => {
  await page.goto("/scan-to-pdf");
  const b64 = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(1200, 1600), c = canvas.getContext("2d")!;
    c.fillStyle = "#4a3627"; c.fillRect(0, 0, 1200, 1600);
    c.translate(600, 800); c.rotate(.12); c.fillStyle = "#f0eee8"; c.fillRect(-400, -560, 800, 1120);
    c.fillStyle = "#222"; for (let y = -400; y < 400; y += 45) c.fillRect(-300, y, 600, 8);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: .9 })).arrayBuffer());
    let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  });
  await input(page).setInputFiles({ name: "tilted.jpg", mimeType: "image/jpeg", buffer: Buffer.from(b64, "base64") });
  await page.getByTestId("action").click();
  const pdf = (await save(page)).data;
  const dark = await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (char) => char.charCodeAt(0)), start = bytes.findIndex((byte, i) => byte === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff);
    const bitmap = await createImageBitmap(new Blob([bytes.slice(start)], { type: "image/jpeg" })), { width: w, height: h } = bitmap;
    const c = new OffscreenCanvas(w, h).getContext("2d")!; c.drawImage(bitmap, 0, 0);
    const share = (x: number, y: number, width: number, height: number) => { const d = c.getImageData(x, y, width, height).data; let count = 0; for (let i = 0; i < d.length; i += 4) if (Math.min(d[i], d[i + 1], d[i + 2]) < 200) count++; return count / (d.length / 4); };
    return [share(0, 0, 3, h), share(w - 3, 0, 3, h), share(0, 0, w, 3), share(0, h - 3, w, 3)];
  }, pdf.toString("base64"));
  for (const share of dark) expect(share).toBeLessThan(.005);
});
