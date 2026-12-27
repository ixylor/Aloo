import { test, expect } from "@playwright/test";

test("rate list: type prices, see the sheet, print one clean A4 page", async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { (window as unknown as { printed: number }).printed = 1; }; });
  await page.goto("/rate-list");
  const sheet = page.locator("[data-paper]"), print = page.getByRole("button", { name: "Print or save as PDF" });
  await expect(print).toBeDisabled();
  await page.getByLabel("Shop name").fill("Kumar <b>Digital</b> Seva");
  await page.getByLabel("Your prices").fill("Printing\nPhotocopy A4 2\nColour print 10\n\nForms\nपैन कार्ड 107");
  await expect(sheet).toContainText("Kumar <b>Digital</b> Seva");
  await expect(sheet.locator("b")).toHaveCount(0);
  await expect(sheet).toContainText("₹107");
  await page.getByLabel("Line at the bottom").fill("Prices can change.");
  await expect(sheet).toContainText("Prices can change.");
  await print.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: number }).printed)).toBe(1);
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { level: 1, name: "Shop rate list" })).toBeHidden();
  const pages = async () => ((await page.pdf({ preferCSSPageSize: true })).toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
  expect(await pages()).toBe(1);
  await page.emulateMedia({ media: "screen" });
  // A normal shop's list still fits one sheet: the text gets smaller.
  await page.getByLabel("Your prices").fill(Array.from({ length: 45 }, (_, i) => `Service number ${i + 1} with a longer name ${i + 5}`).join("\n"));
  await expect(sheet).toContainText("Service number 45");
  await page.emulateMedia({ media: "print" });
  expect(await pages()).toBe(1);
});

test("rate list fits a phone and keeps nothing", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/rate-list");
  await page.getByLabel("Your prices").fill("Secret service 99");
  await expect(page.locator("[data-paper]")).toContainText("Secret service");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain("Secret");
});
