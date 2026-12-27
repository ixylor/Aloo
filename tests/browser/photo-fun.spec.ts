import { test, expect, type Page } from "@playwright/test";
import { download } from "./helpers";
import { personPhoto } from "./person-photo";

const input = (page: Page) => page.locator("input[type=file]").first();
const flat = async (page: Page, colour: string, width: number, height: number) => ({ name: "photo.jpg", mimeType: "image/jpeg", buffer: Buffer.from(await page.evaluate(({ colour, width, height }) => { const c = document.createElement("canvas"); c.width = width; c.height = height; const x = c.getContext("2d")!; x.fillStyle = colour; x.fillRect(0, 0, width, height); return c.toDataURL("image/jpeg", .95).split(",")[1]; }, { colour, width, height }), "base64") });
/** Size, how many pixels are near white or near black in each third, and some colours. */
const look = (page: Page, data: Buffer, spots: [number, number][] = []) => page.evaluate(async ({ b64, spots }) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))])), { width, height } = bitmap; const x = new OffscreenCanvas(width, height).getContext("2d")!; x.drawImage(bitmap, 0, 0);
  const { data } = x.getImageData(0, 0, width, height), white = [0, 0, 0]; for (let i = 0; i < data.length; i += 4) if (Math.min(data[i], data[i + 1], data[i + 2]) > 235) white[Math.min(2, Math.floor(i / 4 / width / (height / 3)))]++;
  return { width, height, white, colours: spots.map(([u, v]) => [...x.getImageData(Math.floor(u * width), Math.floor(v * height), 1, 1).data]) };
}, { b64: data.toString("base64"), spots });

test("meme: words at the top and bottom, in Hindi too, shrinking to fit", async ({ page }) => {
  await page.goto("/meme-maker");
  await input(page).setInputFiles(await flat(page, "#1e6edc", 900, 600));
  await page.getByLabel("Top words").fill("जब लाइट चली जाए");
  await page.getByTestId("action").click();
  let seen = await look(page, (await download(page)).data);
  expect([seen.width, seen.height]).toEqual([900, 600]);
  expect(seen.white[0]).toBeGreaterThan(500); expect(seen.white[1] + seen.white[2]).toBe(0);
  await page.getByLabel("Bottom words").fill("and the form is still open ".repeat(8));
  await page.getByTestId("action").click();
  await expect.poll(async () => { seen = await look(page, (await download(page)).data); return seen.white[2]; }).toBeGreaterThan(500);
  const saved = await download(page);
  expect(saved.name).toBe("photo-meme.jpg");
  await page.getByLabel("Where").selectOption("above");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data)).height).toBeGreaterThan(600);
});

test("social sizes: the whole photo fits, with blurred or plain space around it", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/social-size");
  await input(page).setInputFiles(await flat(page, "#dc1e1e", 1000, 500));
  await page.getByRole("combobox", { name: "Size" }).selectOption("square");
  await page.getByTestId("action").click();
  let saved = await download(page);
  let seen = await look(page, saved.data, [[.5, .5], [.5, .05]]);
  expect(saved.name).toBe("photo-1080x1080.jpg");
  expect([seen.width, seen.height]).toEqual([1080, 1080]);
  expect(seen.colours[1][0]).toBeGreaterThan(120);
  await page.getByLabel("Space around").selectOption("white");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data, [[.5, .05]])).colours[0].slice(0, 3)).toEqual([255, 255, 255]);
  await page.getByLabel("Space around").selectOption("crop");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data, [[.5, .02]])).colours[0][1]).toBeLessThan(60);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("blur background: the person stays sharp and the wall turns soft (slow)", async ({ page }) => {
  test.slow(); test.setTimeout(240_000);
  await page.goto("/blur-background");
  const original = await personPhoto(page);
  await expect(page.getByText(/this downloads \d+ MB once/i)).toBeVisible();
  await input(page).setInputFiles({ name: "me.png", mimeType: "image/png", buffer: original });
  await expect(page.getByRole("link", { name: /^Download/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Find the person" }).click();
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /^Download/ })).toBeVisible({ timeout: 200_000 });
  const detail = (data: Buffer, box: [number, number, number, number]) => page.evaluate(async ({ b64, box }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))])); const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!; c.drawImage(bitmap, 0, 0);
    const [x, y, w, h] = box, { data } = c.getImageData(x, y, w, h); let sum = 0; for (let i = 4; i < data.length; i += 4) sum += Math.abs(data[i + 1] - data[i - 3]); return sum / (w * h);
  }, { b64: data.toString("base64"), box });
  await page.getByLabel("How soft").fill("80");
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /^Download/ })).toBeVisible();
  const saved = await download(page), wall: [number, number, number, number] = [20, 20, 160, 200], face: [number, number, number, number] = [265, 235, 110, 60];
  expect(saved.name).toBe("me-blurred.jpg");
  expect(await detail(saved.data, wall)).toBeLessThan(await detail(original, wall) * .5);
  expect(await detail(saved.data, face)).toBeGreaterThan(await detail(original, face) * .6);
});
