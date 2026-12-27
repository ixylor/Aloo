import { test, expect, type Page } from "@playwright/test";
import { personPhoto } from "./person-photo";
import { download } from "./helpers";

// Uses the real person finder (downloaded from the local site), so these tests are slow.
const person = async (page: Page, name = "selfie.png") => ({ name, mimeType: "image/png", buffer: await personPhoto(page) });
const input = (page: Page) => page.locator("input[type=file]").first();
/** Colour names at spots given as fractions of the picture. */
const look = (page: Page, data: Buffer, spots: [number, number][]) => page.evaluate(async ({ b64, spots }) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))])), { width, height } = bitmap;
  const c = new OffscreenCanvas(width, height).getContext("2d")!; c.drawImage(bitmap, 0, 0);
  return spots.map(([x, y]) => { const [r, g, b] = c.getImageData(Math.floor(x * width), Math.floor(y * height), 1, 1).data;
    return Math.min(r, g, b) > 244 ? "white" : b > 235 && g > 210 && r > 185 && r < 225 ? "light blue" : r > 140 && r > b + 40 ? "skin" : b > r + 30 && b < 180 ? "shirt" : "other"; });
}, { b64: data.toString("base64"), spots });
const modelRequests = (page: Page) => { const urls: string[] = []; page.on("request", (request) => { if (request.url().includes("/models/")) urls.push(request.url()); }); return urls; };
async function saveSheet(page: Page) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download JPG" }).click()]);
  const chunks: Buffer[] = []; for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}
/** A spot inside the first photo of a 4x6 sheet, as fractions of the sheet. */
const inFirst = (x: number, y: number): [number, number] => [((152.4 - 146) / 2 + x * 35) / 152.4, ((101.6 - 92) / 2 + y * 45) / 101.6];

test("photo for forms: a busy background becomes white once the person is found, and only then downloads anything", async ({ page }) => {
  test.setTimeout(240_000);
  const models = modelRequests(page);
  await page.goto("/photo-for-forms");
  await input(page).setInputFiles(await person(page));
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toBeVisible();
  await page.getByLabel(/white background/i).first().check();
  await expect(page.getByText(/background is not plain/i)).toBeVisible();
  await expect(page.getByText(/downloads \d+ MB once/i)).toBeVisible();
  expect(models).toEqual([]);
  await page.getByRole("button", { name: "Find the person" }).click();
  await expect(page.getByText(/background is not plain/i)).toBeHidden({ timeout: 200_000 });
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toBeVisible();
  expect(models.length).toBeGreaterThan(0);
  const spots: [number, number][] = [[.03, .03], [.97, .03], [.03, .4], [.97, .4], [.5, .35]];
  expect(await look(page, (await download(page)).data, spots)).toEqual(["white", "white", "white", "white", "skin"]);
  // Moving the crop keeps the white background without asking again.
  await page.getByRole("button", { name: "Move crop frame" }).focus();
  await page.keyboard.press("ArrowDown");
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toBeVisible();
  expect((await look(page, (await download(page)).data, spots)).slice(0, 4)).toEqual(["white", "white", "white", "white"]);
  // The original background comes back when asked.
  await page.getByLabel(/white background/i).first().uncheck();
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toBeVisible();
  expect((await look(page, (await download(page)).data, spots))[0]).toBe("other");
});

test("passport photo sheet: light blue behind everyone, on busy and plain backgrounds", async ({ page }) => {
  test.setTimeout(240_000);
  const models = modelRequests(page);
  await page.goto("/passport-photo-sheet");
  await input(page).setInputFiles([await person(page, "one.png"), await person(page, "two.png")]);
  await expect(page.getByText("8 photos on 1 sheet")).toBeVisible();
  await page.getByRole("combobox", { name: "Background" }).selectOption("blue");
  await expect(page.getByText(/background is not plain/i)).toBeVisible();
  expect(models).toEqual([]);
  await page.getByRole("button", { name: "Find the person" }).click();
  await expect(page.getByText(/background is not plain/i)).toBeHidden({ timeout: 200_000 });
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled({ timeout: 60_000 });
  const spots = [inFirst(.05, .05), inFirst(.95, .05), inFirst(.5, .35)];
  const second = spots.map(([x, y]): [number, number] => [x, y + 47 / 101.6]);
  expect(await look(page, await saveSheet(page), [...spots, ...second])).toEqual(["light blue", "light blue", "skin", "light blue", "light blue", "skin"]);
  // Changing the colour or the copies does not run the finder's download again.
  const before = models.length;
  await page.getByRole("combobox", { name: "Background" }).selectOption("white");
  await expect(page.getByRole("button", { name: "Print", exact: true })).toBeEnabled({ timeout: 60_000 });
  expect((await look(page, await saveSheet(page), spots)).slice(0, 2)).toEqual(["white", "white"]);
  expect(models.length).toBe(before);
});

test("if the person finder can't be downloaded, the page says so and the photo can still be saved", async ({ page }) => {
  await page.route("**/models/**", (route) => route.abort());
  await page.goto("/photo-for-forms");
  await input(page).setInputFiles(await person(page));
  await page.getByLabel(/white background/i).first().check();
  await page.getByRole("button", { name: "Find the person" }).click();
  await expect(page.getByText(/could not (be )?download|check your connection/i).first()).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toBeVisible();
});
