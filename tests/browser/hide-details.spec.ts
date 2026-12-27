import { test, expect, type Page } from "@playwright/test";
import { withExif } from "./helpers";

const width = 800, height = 500;
/** A pale card with a red "number" at 400,300 (200 × 60). */
async function card(page: Page, type: string) {
  const b64 = await page.evaluate(async ({ type, width, height }) => {
    const canvas = new OffscreenCanvas(width, height), context = canvas.getContext("2d")!;
    context.fillStyle = "#cfe3d2"; context.fillRect(0, 0, width, height);
    for (let x = 400; x < 600; x += 10) { context.fillStyle = x % 20 ? "#dc1e1e" : "#ff5050"; context.fillRect(x, 300, 10, 60); }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type, quality: 0.95 })).arrayBuffer());
    let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, { type, width, height });
  return Buffer.from(b64, "base64");
}
async function drag(page: Page, from: [number, number], to: [number, number]) {
  const picture = page.getByRole("img", { name: "Your picture" });
  // The mouse only reaches what is on the screen.
  await picture.evaluate((image) => image.scrollIntoView({ block: "center" }));
  const box = (await picture.boundingBox())!;
  const at = ([x, y]: [number, number]) => [box.x + x / width * box.width, box.y + y / height * box.height] as const;
  await page.mouse.move(...at(from)); await page.mouse.down(); await page.mouse.move(...at(to), { steps: 5 }); await page.mouse.up();
}
async function save(page: Page) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /^Download/ }).click()]);
  const chunks: Buffer[] = []; for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}
/** Counts reddish pixels, and reads the colour at some spots. */
const look = (page: Page, data: Buffer, spots: [number, number][] = []) => page.evaluate(async ({ b64, spots }) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))]));
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!; context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  let red = 0; for (let i = 0; i < data.length; i += 4) if (data[i] > 150 && data[i + 1] < 110) red++;
  return { width: bitmap.width, height: bitmap.height, red, spots: spots.map(([x, y]) => [...data.slice((y * bitmap.width + x) * 4, (y * bitmap.width + x) * 4 + 3)]) };
}, { b64: data.toString("base64"), spots });

test("draw a box over the number: it is gone from the saved file, details about the photo too", async ({ page }) => {
  await page.goto("/hide-details");
  const photo = withExif(await card(page, "image/jpeg"));
  expect((await look(page, photo)).red).toBeGreaterThan(8000);
  await page.locator("#images").setInputFiles({ name: "aadhaar.jpg", mimeType: "image/jpeg", buffer: photo });
  await expect(page.getByRole("img", { name: "Your picture" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Download/ })).toHaveCount(0);
  await drag(page, [385, 285], [615, 375]);
  await expect(page.getByRole("button", { name: "Remove box 1" })).toBeVisible();
  const drawn = (await page.getByRole("button", { name: "Box 1", exact: true }).boundingBox())!, whole = (await page.getByRole("img", { name: "Your picture" }).boundingBox())!;
  expect(Math.abs((drawn.x - whole.x) / whole.width - 385 / width)).toBeLessThan(0.01);
  expect(Math.abs((drawn.y - whole.y) / whole.height - 285 / height)).toBeLessThan(0.01);
  await page.getByTestId("action").click();
  const saved = await save(page);
  expect(saved.name).toBe("aadhaar-hidden.jpg");
  const seen = await look(page, saved.data, [[500, 330], [100, 100]]);
  expect([seen.width, seen.height, seen.red]).toEqual([width, height, 0]);
  expect(Math.max(...seen.spots[0])).toBeLessThan(12);
  expect(Math.abs(seen.spots[1][0] - 0xcf)).toBeLessThan(6);
  const text = saved.data.toString("latin1");
  expect(text).not.toContain("GPS 28.6139N");
  expect(text).not.toContain("Exif");
});

test("boxes work from the keyboard, can be white or squares, and can be taken off", async ({ page }) => {
  await page.goto("/hide-details");
  await page.locator("#images").setInputFiles({ name: "card.png", mimeType: "image/png", buffer: await card(page, "image/png") });
  await page.getByRole("button", { name: "Add a box" }).click();
  const box = page.getByRole("button", { name: "Box 1", exact: true });
  await expect(box).toBeFocused();
  const start = (await box.boundingBox())!;
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await box.boundingBox())!.x).toBeGreaterThan(start.x);
  await page.keyboard.press("Shift+ArrowRight");
  await expect.poll(async () => (await box.boundingBox())!.width).toBeGreaterThan(start.width);
  await page.keyboard.press("Delete");
  await expect(box).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Download/ })).toHaveCount(0);

  await drag(page, [385, 285], [615, 375]);
  await page.getByLabel("Cover with").selectOption("white");
  await page.getByTestId("action").click();
  let seen = await look(page, (await save(page)).data, [[500, 330]]);
  expect([seen.red, ...seen.spots[0]]).toEqual([0, 255, 255, 255]);

  await page.getByLabel("Cover with").selectOption("squares");
  await expect(page.getByText(/numbers.*can sometimes be guessed.*solid box/i)).toBeVisible();
  await page.getByTestId("action").click();
  const squares = await save(page);
  expect(squares.name).toBe("card-hidden.png");
  seen = await look(page, squares.data, [[500, 330]]);
  expect(seen.spots[0]).not.toEqual([255, 255, 255]);

  // Two boxes, then take the first away: its part of the picture comes back.
  await page.getByLabel("Cover with").selectOption("black");
  await drag(page, [20, 20], [120, 90]);
  await page.getByRole("button", { name: "Remove box 1" }).click();
  await page.getByTestId("action").click();
  seen = await look(page, (await save(page)).data, [[60, 50]]);
  expect(seen.red).toBeGreaterThan(8000);
  expect(seen.spots[0]).toEqual([0, 0, 0]);
});

test("fits a phone, refuses a broken file, and keeps nothing", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/hide-details");
  const sent: string[] = [];
  page.on("request", (request) => { if (/^http/.test(request.url()) && request.method() !== "GET") sent.push(request.url()); });
  await page.locator("#images").setInputFiles({ name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") });
  await expect(page.getByText(/could not be opened/i)).toBeVisible();
  await page.locator("#images").setInputFiles({ name: "secret-card.png", mimeType: "image/png", buffer: await card(page, "image/png") });
  await page.getByRole("button", { name: "Add a box" }).click();
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /^Download/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByText(/check the saved picture/i)).toBeVisible();
  expect(sent).toEqual([]);
  expect(await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, await indexedDB.databases()]))).not.toContain("secret-card");
});
