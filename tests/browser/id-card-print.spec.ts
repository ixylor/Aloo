import { test, expect, type Page } from "@playwright/test";

const picture = async (page: Page, name: string, color: string, width = 1000, height = 631, card?: [number, number, number, number]) => {
  const b64 = await page.evaluate(async ({ color, width, height, card }) => {
    const canvas = new OffscreenCanvas(width, height), context = canvas.getContext("2d")!;
    context.fillStyle = card ? "#5a5a5a" : color; context.fillRect(0, 0, width, height);
    if (card) { context.fillStyle = color; context.fillRect(...card); }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, { color, width, height, card });
  return { name, mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
};
async function save(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name }).click()]);
  const chunks: Buffer[] = []; for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}
function sheet(page: Page, data: Buffer, spots: [number, number][]) {
  return page.evaluate(async ({ b64, spots }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))]));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const name = ([r, g, b]: Uint8ClampedArray) => r > 180 && g < 80 && b < 80 ? "red" : b > 180 && r < 80 && g < 80 ? "blue" : Math.min(r, g, b) > 240 ? "white" : Math.max(r, g, b) - Math.min(r, g, b) < 12 ? "grey" : "other";
    return { width: bitmap.width, height: bitmap.height, colors: spots.map(([x, y]) => name(context.getImageData(Math.round(x / 25.4 * 300), Math.round(y / 25.4 * 300), 1, 1).data)) };
  }, { b64: data.toString("base64"), spots });
}
/** The colour at a spot of a screenshot (CSS pixels). */
const imageInfoAt = async (page: Page, shot: Buffer, x: number, y: number) =>
  (await sheet(page, shot, [[x * await page.evaluate(() => devicePixelRatio) / 300 * 25.4, y * await page.evaluate(() => devicePixelRatio) / 300 * 25.4]])).colors[0];
const pagesIn = (pdf: Buffer) => pdf.toString("latin1").match(/\/Type\s*\/Page\b(?!s)/g)?.length;
/** Middle of the front and back of the first card on A4, side by side (block centred across the page). */
const left = (210 - 85.6 * 2 - 4) / 2;

test("front and back print at true card size, side by side on A4, as JPG and PDF", async ({ page }) => {
  await page.goto("/id-card-print");
  await page.getByLabel("Front of the card").setInputFiles(await picture(page, "front.png", "#dc1e1e"));
  await expect(page.getByText("1 card on 1 sheet")).toBeVisible();
  await page.getByLabel("Back of the card").setInputFiles(await picture(page, "back.png", "#1e1edc"));
  await expect(page.getByRole("combobox", { name: "Paper" })).toHaveValue("a4");
  await page.getByLabel(/^Copies/).fill("5");
  await expect(page.getByText("5 cards on 1 sheet")).toBeVisible();
  const jpg = await save(page, "Download JPG");
  expect(jpg.name).toBe("id-cards.jpg");
  const y = 297 / 2; // The third of five rows is centred on the page.
  expect(await sheet(page, jpg.data, [[left + 42.8, y], [left + 85.6 + 4 + 42.8, y], [left + 85.6 + 2, y], [3, 3]])).toEqual({
    width: 2480, height: 3508, colors: ["red", "blue", "white", "white"],
  });
  // The front is 85.6 mm wide: red just inside both edges, white just outside.
  expect((await sheet(page, jpg.data, [[left + 1.5, y], [left + 84.1, y], [left - 1, y], [left + 86.6, y]])).colors).toEqual(["red", "red", "white", "white"]);
  const pdf = await save(page, "Download PDF");
  expect(pdf.name).toBe("id-cards.pdf");
  expect(pagesIn(pdf.data)).toBe(1);
});

test("printing on both sides puts the backs on their own page", async ({ page }) => {
  await page.goto("/id-card-print");
  await page.getByLabel("Front of the card").setInputFiles(await picture(page, "front.png", "#dc1e1e"));
  await page.getByLabel("Back of the card").setInputFiles(await picture(page, "back.png", "#1e1edc"));
  await page.getByLabel("Layout").selectOption("twoSided");
  await expect(page.getByText("1 card on 2 pages")).toBeVisible();
  await expect(page.getByText(/flip on the long edge/i)).toBeVisible();
  expect(pagesIn((await save(page, "Download PDF")).data)).toBe(2);
});

test("a photo taken at an angle or with the table around it is cut to the marked corners", async ({ page }) => {
  await page.goto("/id-card-print");
  await page.getByLabel("Front of the card").setInputFiles(await picture(page, "table.png", "#dc1e1e", 800, 600, [160, 150, 480, 300]));
  await page.getByRole("button", { name: "Adjust front" }).click();
  // The photo itself is on screen, not just the corner marks.
  const shown = page.getByRole("img", { name: "Front photo" });
  await expect.poll(() => shown.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);
  const photo = (await shown.boundingBox())!;
  const seen = await imageInfoAt(page, await page.screenshot(), photo.x + photo.width / 2, photo.y + photo.height / 2);
  expect(seen).toBe("red");
  for (const [name, x, y] of [["Top left corner", 160, 150], ["Top right corner", 640, 150], ["Bottom right corner", 640, 450], ["Bottom left corner", 160, 450]] as const) {
    const handle = page.getByRole("button", { name });
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(photo.x + x / 800 * photo.width, photo.y + y / 600 * photo.height, { steps: 4 });
    await page.mouse.up();
  }
  // Arrow keys move a corner too.
  await page.getByRole("button", { name: "Top left corner" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("1 card on 1 sheet")).toBeVisible();
  const { colors } = await sheet(page, (await save(page, "Download JPG")).data, [[left + 3, 297 / 2 - 24], [left + 82.6, 297 / 2 + 24], [left + 42.8, 297 / 2]]);
  expect(colors).toEqual(["red", "red", "red"]);
});

test("several customers, black and white, turning a photo, and taking a card off", async ({ page }) => {
  await page.goto("/id-card-print");
  await page.getByLabel("Front of the card").setInputFiles(await picture(page, "asha.png", "#dc1e1e", 631, 1000));
  await page.getByRole("button", { name: "Turn front" }).click();
  await page.getByRole("button", { name: "Add another card" }).click();
  await page.getByLabel("Front of the card").nth(1).setInputFiles(await picture(page, "vijay.png", "#1e1edc"));
  await expect(page.getByText("2 cards on 1 sheet")).toBeVisible();
  await page.getByLabel("Black and white").check();
  await expect(page.getByText("2 cards on 1 sheet")).toBeVisible();
  const { colors } = await sheet(page, (await save(page, "Download JPG")).data, [[left + 42.8, 297 / 2 - 29], [left + 42.8, 297 / 2 + 29]]);
  expect(colors).toEqual(["grey", "grey"]);
  await page.getByRole("button", { name: "Remove card 1" }).click();
  await expect(page.getByText("1 card on 1 sheet")).toBeVisible();
});

test("prints only the sheet at true size, and says what a printed copy is", async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { (window as unknown as { printed: number }).printed = 1; }; });
  await page.goto("/id-card-print");
  await expect(page.getByText(/UIDAI/).first()).toBeVisible();
  await page.getByLabel("Front of the card").setInputFiles(await picture(page, "front.png", "#dc1e1e"));
  await page.getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: number }).printed)).toBe(1);
  await page.emulateMedia({ media: "print" });
  const box = (await page.locator("[data-print-sheet]").boundingBox())!;
  expect([Math.round(box.width), Math.round(box.height)]).toEqual([794, 1123]);
  await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
  const printout = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  const boxes = [...printout.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/g)].map((match) => [Math.round(Number(match[1])), Math.round(Number(match[2]))]);
  expect(boxes).toEqual([[595, 842]]);
});

test("a broken file says so, and nothing about the card is kept or sent", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/id-card-print");
  const sent: string[] = [];
  page.on("request", (request) => { if (/^http/.test(request.url()) && request.method() !== "GET") sent.push(request.url()); });
  await page.getByLabel("Front of the card").setInputFiles({ name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") });
  await expect(page.getByText(/bad\.jpg.*could not be opened/i)).toBeVisible();
  await page.getByLabel("Front of the card").setInputFiles(await picture(page, "aadhaar-1234.png", "#dc1e1e"));
  await expect(page.getByText("1 card on 1 sheet")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(sent).toEqual([]);
  const kept = await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, await indexedDB.databases(), await caches.keys()]));
  expect(kept).not.toContain("aadhaar-1234");
});
