import { test, expect } from "@playwright/test";

test("colour converter: type any format or pick a colour, and copy the others", async ({ page, context, browserName }) => {
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/color-converter");
  const box = (name: string) => page.getByRole("textbox", { name, exact: true });
  await box("HEX").fill("#369");
  await expect(box("RGB")).toHaveValue("rgb(51, 102, 153)");
  await expect(box("HSL")).toHaveValue("hsl(210, 50%, 40%)");
  await expect(box("CMYK")).toHaveValue("cmyk(67%, 33%, 0%, 40%)");
  await expect(box("OKLCH")).toHaveValue(/^oklch\([\d.]+% [\d.]+ [\d.]+\)$/);
  await expect(page.getByLabel("Pick a colour")).toHaveValue("#336699");
  // What is being typed is left alone until the person leaves the box.
  await expect(box("HEX")).toHaveValue("#369");
  await box("HEX").blur();
  await expect(box("HEX")).toHaveValue("#336699");

  await box("HSL").fill("hsl(0, 100%, 50%)");
  await expect(box("HEX")).toHaveValue("#ff0000");
  await page.getByLabel("Pick a colour").fill("#00ff00");
  await expect(box("RGB")).toHaveValue("rgb(0, 255, 0)");

  // A mistake says so and keeps the last good colour in the other boxes.
  await box("RGB").fill("rgb(300, 0, 0)");
  await expect(page.getByText(/can't read this colour/i)).toBeVisible();
  await expect(box("RGB")).toHaveAttribute("aria-invalid", "true");
  await expect(box("HEX")).toHaveValue("#00ff00");
  await box("RGB").fill("rgb(1, 2, 3)");
  await expect(page.getByText(/can't read this colour/i)).toBeHidden();
  await expect(box("HEX")).toHaveValue("#010203");

  await box("OKLCH").fill("oklch(70% 0.4 150)");
  await expect(page.getByText(/closest colour/i)).toBeVisible();

  await box("HEX").fill("#336699");
  await page.getByRole("button", { name: "Copy RGB" }).click();
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("rgb(51, 102, 153)");
});

test("colour converter: contrast checker gives the ratio and plain verdicts", async ({ page }) => {
  await page.goto("/color-converter");
  const contrast = page.getByRole("region", { name: "Is the text easy to read?" });
  await contrast.getByLabel("Text colour").fill("#777777");
  await contrast.getByLabel("Background colour").fill("#ffffff");
  await expect(contrast.getByText("4.47 : 1")).toBeVisible();
  await expect(contrast.getByRole("row", { name: /Normal text/ })).toHaveText(/Normal text\s*Fail\s*Fail/);
  await expect(contrast.getByRole("row", { name: /Large text/ })).toHaveText(/Large text\s*Pass\s*Fail/);
  await contrast.getByRole("button", { name: "Swap" }).click();
  await expect(contrast.getByLabel("Text colour")).toHaveValue("#ffffff");
  await expect(contrast.getByText("4.47 : 1")).toBeVisible();
  await contrast.getByLabel("Text colour").fill("nonsense");
  await expect(contrast.getByText(/can't read/i)).toBeVisible();
  await expect(contrast.getByText("4.47 : 1")).toBeHidden();
});

test("colour converter: found with either spelling, and fits a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const word of ["color", "colour", "contrast"]) {
    await page.goto("/");
    await page.getByRole("searchbox").fill(word);
    await expect(page.getByRole("link", { name: /Colour converter/ }).first()).toBeVisible();
  }
  await page.goto("/color-converter");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // Every value can be read in full.
  for (const name of ["HEX", "RGB", "HSL", "OKLCH", "CMYK"]) {
    const box = page.getByRole("textbox", { name, exact: true });
    expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth), name).toBe(true);
  }
});
