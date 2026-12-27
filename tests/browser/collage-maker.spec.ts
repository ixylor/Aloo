import { test, expect, type Page } from "@playwright/test";
import { download } from "./helpers";

const flat = async (page: Page, name: string, color: string, width = 900, height = 600) => {
  const b64 = await page.evaluate(async ({ color, width, height }) => {
    const canvas = new OffscreenCanvas(width, height), c = canvas.getContext("2d")!; c.fillStyle = color; c.fillRect(0, 0, width, height);
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()); let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, { color, width, height });
  return { name, mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
};
const look = (page: Page, data: Buffer, spots: [number, number][] = []) => page.evaluate(async ({ b64, spots }) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))])), { width, height } = bitmap;
  const c = new OffscreenCanvas(width, height).getContext("2d")!; c.drawImage(bitmap, 0, 0);
  const name = ([r, g, b]: Uint8ClampedArray) => r > 180 && g < 90 && b < 90 ? "red" : g > 150 && r < 90 && b < 90 ? "green" : b > 180 && r < 90 && g < 90 ? "blue" : Math.min(r, g, b) > 240 ? "white" : Math.max(r, g, b) < 25 ? "black" : "other";
  return { width, height, colors: spots.map(([x, y]) => name(c.getImageData(Math.floor(x * width), Math.floor(y * height), 1, 1).data)) };
}, { b64: data.toString("base64"), spots });
const input = (page: Page) => page.locator("input[type=file]").first();
const three = async (page: Page) => [await flat(page, "red.png", "#dc1e1e"), await flat(page, "green.png", "#1ebe1e"), await flat(page, "blue.png", "#1e1edc")];

test("photos fill a collage in order; shape, gap and background follow the settings", async ({ page }) => {
  await page.goto("/collage-maker");
  await input(page).setInputFiles((await three(page)).slice(0, 1));
  await expect(page.getByText("Add at least 2 photos.")).toBeVisible();
  await input(page).setInputFiles((await three(page)).slice(1, 2));
  await page.getByTestId("action").click();
  const saved = await download(page);
  expect(saved.name).toBe("collage.jpg");
  const seen = await look(page, saved.data, [[.02, .02], [.98, .98], [.001, .001]]);
  expect([seen.width, seen.height]).toEqual([2400, 2400]);
  expect(seen.colors).toEqual(["red", "green", "white"]);
  await page.getByRole("combobox", { name: "Picture shape" }).selectOption("16:9");
  await page.getByRole("slider", { name: "Gap" }).fill("0");
  await page.getByTestId("action").click();
  await expect.poll(async () => { const { width, height, colors } = await look(page, (await download(page)).data, [[0, 0]]); return [width, height, ...colors]; }).toEqual([2400, 1350, "red"]);
  await page.getByRole("slider", { name: "Gap" }).fill("30");
  await page.getByLabel("Gap colour").fill("#000000");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data, [[.001, .001]])).colors).toEqual(["black"]);
  await page.getByRole("combobox", { name: "Save as" }).selectOption("png");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await download(page)).name).toBe("collage.png");
});

test("layouts change with the number of photos; order, removing and adjusting", async ({ page }) => {
  await page.goto("/collage-maker");
  await input(page).setInputFiles(await three(page));
  const layouts = page.getByRole("combobox", { name: "Layout" }).getByRole("option");
  const before = await layouts.allTextContents();
  expect(before.length).toBeGreaterThanOrEqual(2);
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data, [[.02, .02]])).colors).toEqual(["red"]);
  await page.getByRole("button", { name: "Move green.png up" }).click();
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data, [[.02, .02]])).colors).toEqual(["green"]);
  await page.getByRole("button", { name: "Adjust green.png" }).click();
  await page.getByRole("button", { name: "Crop frame" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(1);
  await page.getByRole("button", { name: "Remove green.png" }).click();
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data, [[.02, .02], [.98, .98]])).colors).toEqual(["red", "blue"]);
  expect(await layouts.allTextContents()).not.toEqual(before);
});

test("too many photos, broken files and a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/collage-maker");
  const [red] = await three(page);
  await input(page).setInputFiles([...Array(10).fill(0).map((_, i) => ({ ...red, name: `a-very-long-name-from-a-phone-camera-${i}.png` })), { name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") }]);
  await expect(page.getByText(/up to 9 photos/i)).toBeVisible();
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto("/collage-maker");
  await input(page).setInputFiles([red, { name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") }]);
  await expect(page.getByText(/bad\.jpg.*could not be opened/i)).toBeVisible();
});
