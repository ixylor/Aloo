import { test, expect } from "@playwright/test";

test("Kruti Dev to Unicode and back, with a hint when the text goes the other way", async ({ page }) => {
  await page.goto("/kruti-dev-to-unicode");
  const input = page.getByRole("textbox", { name: "Your text" });
  const result = page.getByRole("textbox", { name: "Result" });
  await input.fill("Hkkjr ,d fo'kky ns'k gSA fgUnh jk\"Vª dh Hkk\"kk gSA");
  await expect(result).toHaveValue("भारत एक विशाल देश है। हिन्दी राष्ट्र की भाषा है।");
  await expect(result).toHaveAttribute("lang", "hi");

  // Unicode pasted while Kruti Dev → Unicode is chosen: say so, then change it the other way.
  await input.fill("कार्य स्थिति");
  await expect(page.getByText(/looks like Unicode Hindi already/)).toBeVisible();
  await page.getByRole("button", { name: "Unicode → Kruti Dev" }).click();
  await expect(result).toHaveValue("dk;Z fLFkfr");
  await expect(page.getByText(/looks like Unicode Hindi already/)).toBeHidden();

  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download as .txt" }).click()]);
  expect(download.suggestedFilename()).toBe("converted.txt");
});
