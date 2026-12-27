import { test, expect } from "@playwright/test";

test("Clean up text joins broken lines, removes hidden characters and says what changed", async ({ page }) => {
  await page.goto("/clean-text");
  const input = page.getByRole("textbox", { name: "Your text" });
  const result = page.getByRole("textbox", { name: "Result" });
  await input.fill("  The  form must be filled\u200B before the\nlast date. Infor-\nmation is on\u00A0the site.\n\n\n- Bring a photo\n- Bring “two” copies  ");
  await expect(result).toHaveValue("The form must be filled before the last date. Information is on the site.\n\n- Bring a photo\n- Bring “two” copies");
  const changes = page.getByRole("list", { name: "What changed" });
  await expect(changes).toContainText("Joined 1 broken line");
  await expect(changes).toContainText("Mended 1 word split by a hyphen");
  await expect(changes).toContainText("Removed 1 hidden character");
  await expect(changes).toContainText("Changed 1 special space to normal spaces");

  await page.getByLabel(/Straighten curly quotes/).check();
  await page.getByLabel("Remove empty lines").check();
  await expect(result).toHaveValue("The form must be filled before the last date. Information is on the site.\n- Bring a photo\n- Bring \"two\" copies");
  await expect(changes).toContainText("Straightened 2 curly quotes");

  await input.fill("already clean");
  await expect(changes).toContainText("Nothing needed cleaning.");
});
