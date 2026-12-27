import { test, expect } from "@playwright/test";
import { makeImage } from "./helpers";

test("photo check: says what matches, what doesn't, and hands the photo over to be fixed", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/photo-check");
  const result = page.getByRole("region", { name: "Result" });
  await page.getByLabel("Which form?").selectOption("generic-photo");
  await page.locator("#images").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: await makeImage(page, 700, 900, "image/png") });
  await expect(result).toContainText("700 × 900");
  await expect(result).toContainText("350 × 450");
  await expect(result.locator("[data-check=type]")).toHaveAttribute("data-ok", "false");
  await expect(result.locator("[data-check=size]")).toHaveAttribute("data-ok", "false");
  // Not by colour alone.
  await expect(result.locator("[data-check=size]")).toContainText(/needs a change/i);
  await expect(page.getByText(/official notice/i)).toBeVisible();

  await page.getByLabel("Which form?").selectOption("custom");
  await page.getByLabel("Width (px)").fill("300");
  await page.getByLabel("Height (px)").fill("200");
  await page.getByLabel("Smallest size (KB)").fill("0");
  await page.getByLabel("Largest size (KB)").fill("500");
  await page.locator("#images").setInputFiles({ name: "ok.jpg", mimeType: "image/jpeg", buffer: await makeImage(page, 300, 200, "image/jpeg") });
  await expect(result).toContainText(/matches these rules/i);
  // The file's real type counts, not its name.
  await page.locator("#images").setInputFiles({ name: "fake.jpg", mimeType: "image/jpeg", buffer: await makeImage(page, 300, 200, "image/png") });
  await expect(result.locator("[data-check=type]")).toHaveAttribute("data-ok", "false");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.getByRole("button", { name: "Fix it in Photo for forms" }).click();
  await expect(page).toHaveURL(/\/photo-for-forms/);
  await expect(page.locator("#photo-crop")).toBeVisible();
});

test("a broken picture says so", async ({ page }) => {
  await page.goto("/photo-check");
  await page.locator("#images").setInputFiles({ name: "bad.jpg", mimeType: "image/jpeg", buffer: Buffer.from("nope") });
  await expect(page.getByText(/could not be opened|not a picture/i)).toBeVisible();
});
