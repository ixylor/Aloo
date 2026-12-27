import { test, expect, type Page } from "@playwright/test";

/** 800 × 600 PNG: red, green, blue and see-through quarters, and one white pixel at 200, 150. */
async function quarters(page: Page) {
  const b64 = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(800, 600), context = canvas.getContext("2d")!;
    for (const [color, x, y] of [["#c81e1e", 0, 0], ["#1ec81e", 400, 0], ["#1e1ec8", 0, 300]] as const) {
      context.fillStyle = color; context.fillRect(x, y, 400, 300);
    }
    context.fillStyle = "#fff"; context.fillRect(200, 150, 1, 1);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
    let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  });
  return { name: "quarters.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
}

async function open(page: Page) {
  await page.goto("/image-color-picker");
  await page.locator("input[type=file]").first().setInputFiles(await quarters(page));
  await expect(page.getByLabel("Photo: choose a spot")).toBeVisible();
}
const box = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });

test("photo colour picker: click, arrow keys and exact numbers all read the true pixel", async ({ page }) => {
  await open(page);
  const photo = page.getByLabel("Photo: choose a spot");
  const area = (await photo.boundingBox())!;
  await photo.click({ position: { x: area.width * .25, y: area.height * .2 } });
  await expect(box(page, "HEX")).toHaveValue("#c81e1e");
  await expect(box(page, "RGB")).toHaveValue("rgb(200, 30, 30)");
  await expect(box(page, "HSL")).toHaveValue("hsl(0, 74%, 45%)");
  await photo.click({ position: { x: area.width * .75, y: area.height * .2 } });
  await expect(box(page, "HEX")).toHaveValue("#1ec81e");

  // One pixel, which a shrunken preview would blur away.
  await page.getByLabel("Across (px)").fill("200");
  await page.getByLabel("Down (px)").fill("150");
  await expect(box(page, "HEX")).toHaveValue("#ffffff");
  await photo.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByLabel("Across (px)")).toHaveValue("201");
  await expect(box(page, "HEX")).toHaveValue("#c81e1e");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(page.getByLabel("Down (px)")).toHaveValue("160");
  await expect(page.getByRole("img", { name: "Close-up of the chosen spot" })).toBeVisible();

  // Staying inside the photo.
  await page.getByLabel("Across (px)").fill("5000");
  await page.getByLabel("Across (px)").blur();
  await expect(page.getByLabel("Across (px)")).toHaveValue("799");
  await page.getByLabel("Down (px)").fill("599");
  await expect(page.getByText("This spot is see-through.")).toBeVisible();
});

test("photo colour picker: main colours, how many, and copying", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const palette = page.getByRole("region", { name: "Main colours" });
  const colors = palette.getByRole("button", { name: /^Copy #[0-9a-f]{6}$/ });
  for (const hex of ["#c81e1e", "#1ec81e", "#1e1ec8"]) await expect(palette.getByRole("button", { name: `Copy ${hex}` })).toBeVisible();
  await expect(palette.getByText("33%").first()).toBeVisible();
  await expect(palette.getByLabel("How many colours")).toHaveValue("5");
  expect(await colors.count()).toBeLessThanOrEqual(5);
  await palette.getByRole("button", { name: "Copy #1ec81e" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("#1ec81e");
  await palette.getByRole("button", { name: "Copy all" }).click();
  expect((await page.evaluate(() => navigator.clipboard.readText())).split("\n").sort().slice(0, 3)).toEqual(expect.arrayContaining(["#1e1ec8"]));

  // A photo with many colours follows the number asked for.
  const many = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(256, 256), context = canvas.getContext("2d")!;
    for (let x = 0; x < 256; x += 4) for (let y = 0; y < 256; y += 4) { context.fillStyle = `rgb(${x} ${y} 128)`; context.fillRect(x, y, 4, 4); }
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
    let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  });
  await page.locator("input[type=file]").first().setInputFiles({ name: "many.png", mimeType: "image/png", buffer: Buffer.from(many, "base64") });
  await expect(palette.getByRole("button", { name: "Copy #1ec81e" })).toBeHidden();
  await expect(colors).toHaveCount(5);
  await palette.getByLabel("How many colours").selectOption("8");
  await expect(colors).toHaveCount(8);
});

test("photo colour picker: a broken file says so, and the page fits a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator("input[type=file]").first().setInputFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
  await expect(page.getByText(/could not be opened/)).toBeVisible();
  await expect(page.getByLabel("Photo: choose a spot")).toBeHidden();
});

test("photo colour picker: opens a photo handed over from the homepage", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").first().setInputFiles(await quarters(page));
  await page.getByRole("link", { name: /Photo colour picker/ }).first().click();
  await expect(page).toHaveURL(/\/image-color-picker/);
  await expect(page.getByLabel("Photo: choose a spot")).toBeVisible();
});
