import { test, expect, type Page } from "@playwright/test";
import { makeBarcode } from "../../apps/web/src/lib/barcode";

async function downloadFrom(page: Page, name: RegExp) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}

/** Reads one row of a saved picture back to a string of bars (1) and spaces (0). */
function readBars(page: Page, png: Buffer, modules: number) {
  return page.evaluate(async ({ b64, modules }) => {
    const bytes = Uint8Array.from(atob(b64), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const row = context.getImageData(0, Math.floor(bitmap.height / 4), bitmap.width, 1).data;
    const dark: boolean[] = [];
    let grey = 0;
    for (let x = 0; x < bitmap.width; x++) {
      dark.push(row[x * 4] < 128);
      if (row[x * 4] !== 0 && row[x * 4] !== 255) grey++;
    }
    const first = dark.indexOf(true);
    const scale = (dark.lastIndexOf(true) + 1 - first) / modules;
    let bars = "";
    for (let i = 0; i < modules; i++) bars += dark[Math.floor(first + (i + .5) * scale)] ? "1" : "0";
    return { bars, scale, grey, margin: first / scale };
  }, { b64: png.toString("base64"), modules });
}

const bars = (kind: "code128" | "ean13" | "upca", text: string) => {
  const code = makeBarcode(kind, text);
  if (!code.ok) throw new Error(code.message);
  return code.modules;
};

test("barcode generator: makes each kind, checks numbers, saves sharp pictures", async ({ page }) => {
  await page.goto("/barcode-generator");
  const picture = page.getByRole("img", { name: "Barcode" });
  const text = page.getByRole("textbox", { name: "Text or number" });
  const kind = page.getByLabel("Kind of barcode");
  await expect(picture).toBeHidden();
  await expect(kind).toHaveValue("code128");

  await text.fill("ABC-12345");
  await expect(picture).toBeVisible();
  const svg = await downloadFrom(page, /download svg/i);
  expect(svg.name).toBe("barcode.svg");
  expect(svg.data.toString()).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  expect(svg.data.toString()).toContain("ABC-12345");
  const png = await downloadFrom(page, /download png/i);
  expect(png.name).toBe("barcode.png");
  const expected = bars("code128", "ABC-12345");
  const read = await readBars(page, png.data, expected.length);
  expect(read.bars).toBe(expected);
  expect(Number.isInteger(read.scale)).toBe(true);
  expect(read.grey).toBe(0);
  expect(read.margin).toBeGreaterThanOrEqual(10);

  await kind.selectOption("ean13");
  await expect(picture).toBeHidden();
  await expect(page.getByText(/only digits/i)).toBeVisible();
  await text.fill("4006381333932");
  await expect(page.getByText(/The last digit should be 1\./)).toBeVisible();
  await expect(picture).toBeHidden();
  await text.fill("400638133393");
  await expect(picture).toBeVisible();
  await expect(page.getByText(/4006381333931/).first()).toBeVisible();
  const ean = await downloadFrom(page, /download png/i);
  expect((await readBars(page, ean.data, 95)).bars).toBe(bars("ean13", "4006381333931"));

  await kind.selectOption("upca");
  await text.fill("036000291452");
  await expect(picture).toBeVisible();

  await text.fill("");
  await expect(picture).toBeHidden();
  await expect(page.getByText("Type something to make a barcode.")).toBeVisible();
});

test("barcode generator: the text under the bars can be left out, and nothing is sent", async ({ page }) => {
  await page.goto("/barcode-generator");
  await page.waitForLoadState("networkidle");
  const requests: string[] = [];
  page.on("request", (request) => { if (/^http/.test(request.url())) requests.push(request.url()); });
  await page.getByRole("textbox", { name: "Text or number" }).fill("HELLO");
  const words = page.getByLabel("Show the text under the bars");
  await expect(words).toBeChecked();
  expect((await downloadFrom(page, /download svg/i)).data.toString()).toContain("<text");
  await words.uncheck();
  expect((await downloadFrom(page, /download svg/i)).data.toString()).not.toContain("<text");
  expect(requests).toEqual([]);
});

test("barcode generator: found by searching for barcode, and fits a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await page.getByRole("searchbox").fill("barcode");
  await expect(page.getByRole("link", { name: /Barcode generator/ }).first()).toBeVisible();
  await page.goto("/barcode-generator");
  await page.getByRole("textbox", { name: "Text or number" }).fill("A long barcode 0123456789 with many characters in it");
  await expect(page.getByRole("img", { name: "Barcode" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
