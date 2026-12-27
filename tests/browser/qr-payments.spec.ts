import { test, expect, type Page } from "@playwright/test";

async function save(page: Page, name: RegExp) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name }).click()]);
  const chunks: Buffer[] = []; for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}

test("UPI payment: checks the details, shows who gets paid, and makes a card to print", async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { (window as unknown as { printed: number }).printed = 1; }; });
  await page.goto("/qr-code-generator");
  await page.getByRole("radio", { name: "UPI payment" }).check();
  const code = page.getByRole("img", { name: "QR code" });
  await expect(page.getByText("Type the UPI ID and name to make a QR code.")).toBeVisible();
  await page.getByLabel("UPI ID").fill("sharma");
  await page.getByLabel("Name of the person or shop").fill("Sharma Store");
  await expect(page.getByText(/UPI ID.*like name@bank/i)).toBeVisible();
  await expect(code).toBeHidden();
  await page.getByLabel("UPI ID").fill("sharma@okbank");
  await expect(code).toBeVisible();
  await page.getByLabel("Amount (₹)").fill("1250.5");
  // People should test with their own phone before relying on it.
  await expect(page.getByText(/scan it.*check the name/i)).toBeVisible();
  const png = await save(page, /download png/i);
  expect(png.name).toBe("qr-code.png");

  await page.getByRole("button", { name: "Print a card" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: number }).printed)).toBe(1);
  await page.emulateMedia({ media: "print" });
  const card = page.locator("[data-print-card]");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Sharma Store");
  await expect(card).toContainText("sharma@okbank");
  await expect(card).toContainText("₹1,250.50");
  await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
  await expect(page.getByLabel("UPI ID")).toBeHidden();
});

test("contact card, and nothing typed is kept or sent", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/qr-code-generator");
  const sent: string[] = [];
  page.on("request", (request) => { if (/^http/.test(request.url()) && !request.url().endsWith(".wasm") && !request.url().includes("/_astro/")) sent.push(request.url()); });
  await page.getByRole("radio", { name: "Contact" }).check();
  await page.getByLabel("Full name").fill("Ravi Kumar");
  await expect(page.getByRole("img", { name: "QR code" })).toBeHidden();
  await page.getByLabel("Phone number").fill("+91 98765 43210");
  await expect(page.getByRole("img", { name: "QR code" })).toBeVisible();
  await page.getByLabel("Shop or company").fill("Kumar Stores");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(sent).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain("Ravi");
});
