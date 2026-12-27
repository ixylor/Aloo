import { test, expect, type Page } from "@playwright/test";

const logo = async (page: Page, width = 600, height = 400) => {
  const b64 = await page.evaluate(async ([width, height]) => {
    const canvas = new OffscreenCanvas(width, height), c = canvas.getContext("2d")!; c.fillStyle = "#dc1e1e"; c.fillRect(0, 0, width, height);
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()); let text = ""; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text);
  }, [width, height]);
  return { name: "logo.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
};
async function save(page: Page, name: string | RegExp) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name }).or(page.getByRole("button", { name })).first().click()]);
  const chunks: Buffer[] = []; for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}
/** Size, and the colour and see-through-ness of the corner, middle and middle of the top edge. */
const look = (page: Page, data: Buffer) => page.evaluate(async (b64) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))], { type: "image/png" })), { width, height } = bitmap;
  const c = new OffscreenCanvas(width, height).getContext("2d")!; c.drawImage(bitmap, 0, 0);
  const at = (x: number, y: number) => { const [r, g, b, a] = c.getImageData(x, y, 1, 1).data; return a < 40 ? "clear" : r > 180 && g < 80 && b < 80 ? "red" : r < 80 && g < 80 && b > 180 ? "blue" : "other"; };
  return { width, height, corner: at(0, 0), middle: at(width >> 1, height >> 1), top: at(width >> 1, 0) };
}, data.toString("base64"));

test("one picture becomes favicon.ico, the PNG sizes, a manifest and the lines to paste", async ({ page, context, browserName }) => {
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/favicon-maker");
  await page.locator("input[type=file]").first().setInputFiles(await logo(page));
  await page.getByTestId("action").click();
  const ico = await save(page, "Download favicon.ico");
  expect(ico.name).toBe("favicon.ico");
  expect(ico.data.readUInt16LE(4)).toBe(3);
  for (const [i, size] of [16, 32, 48].entries()) {
    const at = 6 + i * 16, length = ico.data.readUInt32LE(at + 8), offset = ico.data.readUInt32LE(at + 12);
    const seen = await look(page, ico.data.subarray(offset, offset + length));
    // The whole wide logo is shown, so the space above it is see-through.
    expect(seen).toMatchObject({ width: size, height: size, middle: "red", top: "clear" });
  }
  const zip = await save(page, "Download all as ZIP");
  expect(zip.name).toBe("favicon.zip");
  const names = zip.data.toString("latin1");
  for (const name of ["favicon.ico", "favicon-32.png", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "site.webmanifest"]) expect(names).toContain(name);
  const lines = page.getByRole("textbox", { name: "Lines for your page" });
  await expect(lines).toHaveValue(/<link rel="icon" href="\/favicon\.ico" sizes="48x48">/);
  await expect(lines).toHaveValue(/<link rel="apple-touch-icon" href="\/apple-touch-icon\.png">/);
  await expect(lines).toHaveValue(/<link rel="manifest" href="\/site\.webmanifest">/);
  await page.getByRole("button", { name: "Copy" }).click();
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("apple-touch-icon");
});

test("shape, fill and background", async ({ page }) => {
  await page.goto("/favicon-maker");
  await page.locator("input[type=file]").first().setInputFiles(await logo(page));
  const icon = async () => { const { data } = await save(page, "Download favicon.ico"), at = 6 + 2 * 16; return look(page, data.subarray(data.readUInt32LE(at + 12), data.readUInt32LE(at + 12) + data.readUInt32LE(at + 8))); };
  await page.getByRole("combobox", { name: "Fit" }).selectOption("fill");
  await page.getByTestId("action").click();
  await expect.poll(icon).toMatchObject({ corner: "red", top: "red" });
  await page.getByRole("combobox", { name: "Shape" }).selectOption("circle");
  await page.getByTestId("action").click();
  await expect.poll(icon).toMatchObject({ corner: "clear", middle: "red", top: "red" });
  await page.getByRole("combobox", { name: "Fit" }).selectOption("whole");
  await page.getByRole("combobox", { name: "Shape" }).selectOption("square");
  await page.getByRole("combobox", { name: "Background" }).selectOption("own");
  await page.getByLabel("Background colour").fill("#1414dc");
  await page.getByTestId("action").click();
  await expect.poll(icon).toMatchObject({ corner: "blue", middle: "red", top: "blue" });
});

test("small pictures get a warning, broken ones a plain message, and it fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/favicon-maker");
  await page.locator("input[type=file]").first().setInputFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.from("nope") });
  await page.getByTestId("action").click();
  await expect(page.getByText(/could not be opened/i)).toBeVisible();
  await page.locator("input[type=file]").first().setInputFiles(await logo(page, 60, 60));
  await page.getByTestId("action").click();
  await expect(page.getByText(/larger picture.*sharper/i)).toBeVisible();
  await expect(page.getByRole("link", { name: "Download favicon.ico" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
