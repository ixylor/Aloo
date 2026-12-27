import { test, expect } from "@playwright/test";
import { download, imageInfo, makeImage } from "./helpers";
const file = (name: string, data: string | Buffer) => ({ name, mimeType: "text/csv", buffer: Buffer.from(data) });

test("CSV viewer: opens a big file quickly, sorts, finds, cleans and saves", async ({ page }) => {
  await page.goto("/csv-viewer");
  const lines = ["Name,Amount,Note", ...Array.from({ length: 20_000 }, (_, i) => `Person ${i},"${(i * 37) % 9999}",<b>x</b>`), "Person 5,185,<b>x</b>"];
  await page.locator("input[type=file]").first().setInputFiles(file("list.csv", lines.join("\n")));
  await expect(page.getByText("20,001 rows, 3 columns")).toBeVisible();
  const table = page.getByRole("table");
  await expect(table).toContainText("<b>x</b>"); await expect(table.locator("b")).toHaveCount(0);
  expect(await table.getByRole("row").count()).toBeLessThan(200);
  await page.getByRole("button", { name: /Amount/ }).click(); await page.getByRole("button", { name: /Amount/ }).click();
  await expect(table.getByRole("row").nth(1)).toContainText("9998");
  await page.getByLabel("Find").fill("Person 19999");
  await expect(page.getByText("1 row found")).toBeVisible();
  await page.getByLabel("Find").fill("");
  await page.getByLabel("Remove repeated rows").check();
  await expect(page.getByText("20,000 rows, 3 columns")).toBeVisible();
  const saved = await download(page);
  expect(saved.name).toBe("list-clean.csv");
  expect(saved.data.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  expect(saved.data.toString("utf8").trim().split(/\r?\n/)).toHaveLength(20_001);
});

test("text encoding: fixes unreadable text and saves it for Excel", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/text-encoding");
  await page.locator("input[type=file]").first().setInputFiles({ name: "old.txt", mimeType: "text/plain", buffer: Buffer.from([0x63, 0x61, 0x66, 0xe9]) });
  await expect(page.locator("[data-text-preview]")).toHaveText("café");
  await page.getByLabel("Read it as").selectOption("windows-1251");
  await expect(page.locator("[data-text-preview]")).toHaveText("cafй");
  await page.getByLabel("Read it as").selectOption("windows-1252");
  await page.getByLabel("Save as").selectOption("utf-8-bom");
  const saved = await download(page);
  expect(saved.name).toBe("old-utf-8.txt");
  expect([...saved.data]).toEqual([0xef, 0xbb, 0xbf, 0x63, 0x61, 0x66, 0xc3, 0xa9]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("photo for forms: a size typed in centimetres", async ({ page }) => {
  await page.goto("/photo-for-forms");
  await page.locator("#photo-preset").selectOption("custom");
  await page.getByRole("combobox", { name: "Unit" }).selectOption("cm");
  await expect(page.getByLabel("Height (cm)")).toHaveValue("4.5");
  await page.getByLabel("Width (cm)").fill("3.5"); await page.getByLabel("Height (cm)").fill("4.5"); await page.getByLabel("DPI").fill("200");
  await page.getByLabel("Min size (KB)").fill("10"); await page.getByLabel("Max size (KB)").fill("200");
  await page.locator("input[type=file]").first().setInputFiles({ name: "me.jpg", mimeType: "image/jpeg", buffer: await makeImage(page, 800, 1000) });
  await page.getByTestId("action").click();
  await expect(page.locator("#photo-download")).toBeVisible({ timeout: 20_000 });
  expect(await imageInfo(page, (await download(page)).data)).toEqual({ width: 276, height: 354 });
});
