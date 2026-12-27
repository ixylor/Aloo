import { test, expect } from "@playwright/test";

test("GST calculator: add, remove, split, and a rate of your own", async ({ page }) => {
  await page.goto("/gst-calculator");
  await page.getByLabel("Amount (₹)").fill("1000");
  await page.getByRole("combobox", { name: "GST rate" }).selectOption("18");
  const result = page.getByRole("region", { name: "Result" });
  await expect(result).toContainText("₹1,180");
  await expect(result).toContainText(/CGST.*₹90/s);
  await page.getByRole("radio", { name: "Price already includes GST" }).check();
  await page.getByLabel("Amount (₹)").fill("1180");
  await expect(result).toContainText("₹1,000");
  await page.getByRole("combobox", { name: "GST rate" }).selectOption("own");
  await page.getByLabel("Own rate (%)").fill("5");
  await expect(result).toContainText("₹1,123.81");
  await page.getByLabel("Amount (₹)").fill("-5");
  await expect(page.getByText("Enter an amount of zero or more.")).toBeVisible();
});

test("EMI calculator: monthly payment, total interest, yearly table, and simple or compound interest", async ({ page }) => {
  await page.goto("/emi-calculator");
  await page.getByLabel("Loan amount (₹)").fill("500000");
  await page.getByLabel("Interest rate (% a year)").fill("10");
  await page.getByLabel("Time", { exact: true }).fill("5");
  const result = page.getByRole("region", { name: "Result" });
  await expect(result).toContainText("₹10,623.52");
  await expect(result.getByRole("row")).toHaveCount(6);
  await page.getByRole("combobox", { name: "What to work out" }).selectOption("simple");
  await expect(result).toContainText("₹7,50,000");
  await page.getByRole("combobox", { name: "What to work out" }).selectOption("compound");
  await expect(result).toContainText("₹8,05,255");
});

test("marks and CGPA: names the formula it used", async ({ page }) => {
  await page.goto("/marks-percentage");
  await page.getByRole("combobox", { name: "What do you have?" }).selectOption("cgpa");
  await page.getByLabel("CGPA").fill("8.2");
  const result = page.getByRole("region", { name: "Result" });
  await expect(result).toContainText("77.9%");
  await expect(result).toContainText("8.2 × 9.5");
  await expect(page.getByText(/check.*(board|university)/i)).toBeVisible();
  await page.getByRole("combobox", { name: "What do you have?" }).selectOption("marks");
  await page.getByLabel("Marks you got").first().fill("78");
  await page.getByLabel("Out of").first().fill("100");
  await page.getByRole("button", { name: "Add a subject" }).click();
  await page.getByLabel("Marks you got").nth(1).fill("45");
  await page.getByLabel("Out of").nth(1).fill("50");
  await expect(result).toContainText("82%");
  await page.getByRole("combobox", { name: "What do you have?" }).selectOption("negative");
  await page.getByLabel("Right answers").fill("60");
  await page.getByLabel("Wrong answers").fill("20");
  await page.getByLabel("Marks for a right answer").fill("2");
  await page.getByLabel("Marks cut for a wrong answer").fill("0.5");
  await expect(result).toContainText("110");
});

test("amount in words and cash counter: English, Hindi, and copying", async ({ page, context, browserName }) => {
  if (browserName === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/amount-in-words");
  await page.getByLabel("Amount (₹)").fill("125000.50");
  await expect(page.getByText("One lakh twenty-five thousand rupees and fifty paise only")).toBeVisible();
  await expect(page.getByText("एक लाख पच्चीस हज़ार रुपये और पचास पैसे मात्र")).toBeVisible();
  await page.getByRole("button", { name: "Copy English" }).click();
  if (browserName === "chromium") expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("One lakh");
  await page.goto("/cash-counter");
  await page.getByLabel("₹500").fill("3");
  await page.getByLabel("₹200").fill("1");
  await expect(page.getByRole("region", { name: "Total" })).toContainText("₹1,700");
  await expect(page.getByRole("region", { name: "Total" })).toContainText("One thousand seven hundred rupees only");
  await page.getByRole("button", { name: "Start again" }).click();
  await expect(page.getByLabel("₹500")).toHaveValue("");
});

test("all of them fit a narrow phone and keep nothing", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const id of ["gst-calculator", "emi-calculator", "marks-percentage", "amount-in-words", "cash-counter"]) {
    await page.goto(`/${id}`);
    const first = page.locator("main input[type=number], main input[inputmode]").first();
    await first.fill("987654");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), id).toBe(true);
    expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])), id).not.toContain("987654");
  }
});
