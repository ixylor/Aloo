import { test, expect } from "@playwright/test";

for (const width of [360, 1280]) {
  test(`random picker: From and To have room and stay in their box at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/random-picker");
    await page.getByRole("radio", { name: "Pick a number" }).check();
    const card = (await page.locator("#picker fieldset").last().boundingBox())!;
    for (const name of ["From", "To"]) {
      const field = (await page.getByLabel(name, { exact: true }).boundingBox())!;
      expect(field.width).toBeGreaterThan(110);
      expect(field.x).toBeGreaterThanOrEqual(card.x);
      expect(field.x + field.width).toBeLessThanOrEqual(card.x + card.width);
    }
    await page.getByRole("button", { name: "Pick" }).click();
    const size = await page.locator("#picks").evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
    expect(size).toBeGreaterThanOrEqual(48);
    await expect(page.locator("#picks")).toBeInViewport();
  });
}

test("random picker: a mistake is shown in ordinary words and size, not as a big number", async ({ page }) => {
  await page.goto("/random-picker");
  await page.getByRole("radio", { name: "Pick a number" }).check();
  await page.getByLabel("From", { exact: true }).fill("9");
  await page.getByLabel("To", { exact: true }).fill("1");
  await page.getByRole("button", { name: "Pick" }).click();
  expect(await page.locator("#picks").evaluate((node) => parseFloat(getComputedStyle(node).fontSize))).toBeLessThan(24);
});
