import { test, expect, type Page } from "@playwright/test";
import { download, makeImage } from "./helpers";

/** A PNG with a different colour in each corner: red, green / blue, white. */
async function corners(page: Page, width: number, height: number, name: string) {
  const b64 = await page.evaluate(async ([width, height]) => {
    const canvas = new OffscreenCanvas(width, height), context = canvas.getContext("2d")!;
    for (const [color, x, y] of [["#f00", 0, 0], ["#0f0", 1, 0], ["#00f", 0, 1], ["#fff", 1, 1]] as const) {
      context.fillStyle = color; context.fillRect(x * width / 2, y * height / 2, width / 2, height / 2);
    }
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, [width, height]);
  return { name, mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
}

/** Size and corner colours (top left, top right, bottom left, bottom right). */
function look(page: Page, data: Buffer) {
  return page.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))]));
    const { width, height } = bitmap;
    const context = new OffscreenCanvas(width, height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const names: Record<string, string> = { "255,0,0": "red", "0,255,0": "green", "0,0,255": "blue", "255,255,255": "white" };
    const at = (x: number, y: number) => names[[...context.getImageData(x, y, 1, 1).data.slice(0, 3)].join()] ?? "other";
    return { width, height, corners: [at(2, 2), at(width - 3, 2), at(2, height - 3), at(width - 3, height - 3)] };
  }, data.toString("base64"));
}
const input = (page: Page) => page.locator("input[type=file]").first();

test("rotate and flip: each button does what it says, and presses add up", async ({ page }) => {
  await page.goto("/rotate-flip-image");
  await input(page).setInputFiles(await corners(page, 120, 80, "card.png"));
  await expect(page.getByRole("img", { name: "card.png" })).toBeVisible();
  // Nothing to save until something is changed.
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);

  await page.getByRole("button", { name: "Turn right" }).click();
  await page.getByTestId("action").click();
  const right = await download(page);
  expect(right.name).toMatch(/^card.*\.png$/);
  expect(await look(page, right.data)).toEqual({ width: 80, height: 120, corners: ["blue", "red", "white", "green"] });

  await page.getByRole("button", { name: "Turn left" }).click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);
  await page.getByRole("button", { name: "Flip sideways" }).click();
  await page.getByTestId("action").click();
  expect(await look(page, (await download(page)).data)).toEqual({ width: 120, height: 80, corners: ["green", "red", "white", "blue"] });
  await page.getByRole("button", { name: "Flip upside down" }).click();
  await page.getByTestId("action").click();
  expect(await look(page, (await download(page)).data)).toEqual({ width: 120, height: 80, corners: ["white", "blue", "green", "red"] });
  await page.getByRole("button", { name: "Start again" }).click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);
  await page.getByRole("button", { name: "Turn upside down" }).click();
  await page.getByTestId("action").click();
  expect((await look(page, (await download(page)).data)).corners).toEqual(["white", "blue", "green", "red"]);
});

test("rotate and flip: several photos, only the wide ones, and a ZIP", async ({ page }) => {
  await page.goto("/rotate-flip-image");
  await input(page).setInputFiles([await corners(page, 120, 80, "wide.png"), await corners(page, 80, 120, "tall.png"), await corners(page, 200, 100, "wider.png")]);
  await page.getByLabel("Which photos").selectOption("wide");
  await page.getByRole("button", { name: "Turn right" }).click();
  await page.getByTestId("action").click();
  const links = page.getByRole("link", { name: /download/i });
  await expect(links).toHaveCount(2);
  await expect(page.getByText(/tall\.png.*(left as it is|not changed)/i)).toBeVisible();
  const [zip] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download all as ZIP" }).click()]);
  expect(zip.suggestedFilename()).toMatch(/\.zip$/);
  await page.getByLabel("Which photos").selectOption("all");
  await page.getByTestId("action").click();
  await expect(links).toHaveCount(3);
});

test("rotate and flip: keeps the file type, and says when a file can't be opened", async ({ page }) => {
  await page.goto("/rotate-flip-image");
  await input(page).setInputFiles([
    { name: "photo.jpg", mimeType: "image/jpeg", buffer: await makeImage(page, 300, 200) },
    { name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") },
  ]);
  await page.getByRole("button", { name: "Turn left" }).click();
  await page.getByTestId("action").click();
  const saved = await download(page);
  expect([...saved.data.subarray(0, 2)]).toEqual([0xff, 0xd8]);
  expect(await look(page, saved.data)).toMatchObject({ width: 200, height: 300 });
  await expect(page.getByText(/bad\.jpg.*could not be opened/i)).toBeVisible();
});

test("rotate and flip: fits a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/rotate-flip-image");
  await input(page).setInputFiles(await corners(page, 1200, 300, "a-very-long-file-name-from-a-phone-camera-2026-12-27.png"));
  await page.getByRole("button", { name: "Turn upside down" }).click();
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
