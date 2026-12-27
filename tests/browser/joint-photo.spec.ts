import { test, expect, type Page } from "@playwright/test";
import { download } from "./helpers";

const picture = async (page: Page, name: string, color: string, width = 700, height = 900) => {
  const b64 = await page.evaluate(async ({ color, width, height }) => {
    const canvas = new OffscreenCanvas(width, height), context = canvas.getContext("2d")!;
    if (color === "ink") {
      // A signature: dark strokes on greyish paper.
      context.fillStyle = "#dcdcd6"; context.fillRect(0, 0, width, height);
      context.fillStyle = "#14143c"; context.fillRect(width * .1, height * .45, width * .8, height * .1);
    } else { context.fillStyle = color; context.fillRect(0, 0, width, height); }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, { color, width, height });
  return { name, mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
};
function look(page: Page, data: Buffer, spots: [number, number][]) {
  return page.evaluate(async ({ b64, spots }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))]));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const name = ([r, g, b]: Uint8ClampedArray) => r > 180 && g < 80 && b < 80 ? "red" : b > 180 && r < 80 && g < 80 ? "blue" : Math.min(r, g, b) > 243 ? "white" : Math.max(r, g, b) < 110 ? "dark" : "other";
    return { width: bitmap.width, height: bitmap.height, colors: spots.map(([x, y]) => name(context.getImageData(Math.floor(x * bitmap.width), Math.floor(y * bitmap.height), 1, 1).data)) };
  }, { b64: data.toString("base64"), spots });
}

test("two people side by side, at the exact size and under the KB limit", async ({ page }) => {
  await page.goto("/joint-photo");
  await expect(page.getByRole("combobox", { name: "What to make" })).toHaveValue("side");
  await page.getByLabel("First person").setInputFiles(await picture(page, "ravi.png", "#dc1e1e"));
  await expect(page.getByText("Add the second photo.")).toBeVisible();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);
  await page.getByLabel("Second person").setInputFiles(await picture(page, "sita.png", "#1e1edc", 1200, 900));
  await page.getByLabel("Width (px)").fill("800");
  await page.getByLabel("Height (px)").fill("500");
  await page.getByLabel("Largest size (KB)").fill("40");
  await page.getByTestId("action").click();
  await expect(page.getByText(/800 × 500 px/)).toBeVisible();
  const saved = await download(page);
  expect(saved.name).toBe("joint-photo.jpg");
  expect(saved.data.length).toBeLessThanOrEqual(40_000);
  expect(await look(page, saved.data, [[.25, .5], [.75, .5], [.02, .02], [.98, .98]])).toEqual({ width: 800, height: 500, colors: ["red", "blue", "red", "blue"] });
  await page.getByRole("button", { name: "Swap" }).click();
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data, [[.25, .5], [.75, .5]])).colors).toEqual(["blue", "red"]);
});

test("photo with signature: grey paper turns white, the whole signature shows, name and date go below", async ({ page }) => {
  await page.goto("/joint-photo");
  await page.getByRole("combobox", { name: "What to make" }).selectOption("signature");
  await page.getByLabel("Photo", { exact: true }).setInputFiles(await picture(page, "ravi.png", "#dc1e1e"));
  await page.getByLabel("Signature", { exact: true }).setInputFiles(await picture(page, "sign.png", "ink", 1000, 300));
  await page.getByLabel("Name", { exact: true }).fill("RAVI KUMAR");
  await page.getByLabel("Date", { exact: true }).fill("27-12-2026");
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(1);
  const saved = await download(page);
  expect(saved.name).toBe("photo-with-signature.jpg");
  const { width, height } = await look(page, saved.data, []);
  const column = (await look(page, saved.data, Array.from({ length: 200 }, (_, i): [number, number] => [.5, (i + .5) / 200]))).colors;
  // From the top: photo, then white paper with a dark signature stroke, then the strip with the name and date.
  expect(column.slice(0, 80).every((color) => color === "red")).toBe(true);
  const below = column.slice(column.lastIndexOf("red") + 1);
  expect(below).toContain("dark");
  expect(below.filter((color) => color === "white").length).toBeGreaterThan(5);
  expect(below).not.toContain("blue");
  const edge = (await look(page, saved.data, [[.01, (column.lastIndexOf("red") + 6) / 200], [.01, .99]])).colors;
  expect(edge).toEqual(["white", "white"]);
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(width);
});

test("only a name and date on one photo", async ({ page }) => {
  await page.goto("/joint-photo");
  await page.getByRole("combobox", { name: "What to make" }).selectOption("caption");
  await page.getByLabel("Photo", { exact: true }).setInputFiles(await picture(page, "ravi.png", "#dc1e1e"));
  await expect(page.getByText("Type a name or a date.")).toBeVisible();
  await page.getByLabel("Date", { exact: true }).fill("27-12-2026");
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(1);
  const saved = await download(page);
  expect(saved.name).toBe("photo-with-name.jpg");
  expect((await look(page, saved.data, [[.5, .4], [.01, .985]])).colors).toEqual(["red", "white"]);
});

test("moving the crop, impossible limits, broken files and narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/joint-photo");
  await page.getByLabel("First person").setInputFiles({ name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") });
  await expect(page.getByText(/bad\.jpg.*could not be opened/i)).toBeVisible();
  await page.getByLabel("First person").setInputFiles(await picture(page, "a.png", "#dc1e1e"));
  await page.getByLabel("Second person").setInputFiles(await picture(page, "b.png", "#1e1edc"));
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(1);
  await page.getByRole("button", { name: "Adjust first person" }).click();
  await page.getByRole("button", { name: "Crop frame" }).focus();
  await page.keyboard.press("ArrowDown");
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByLabel("Smallest size (KB)").fill("90");
  await page.getByLabel("Largest size (KB)").fill("50");
  await expect(page.getByText(/smallest size must be less than the largest/i)).toBeVisible();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);
  await page.getByLabel("Largest size (KB)").fill("120");
  await page.getByTestId("action").click();
  const saved = await download(page);
  expect(saved.data.length).toBeGreaterThanOrEqual(90 * 1024);
  expect(saved.data.length).toBeLessThanOrEqual(120_000);
});
