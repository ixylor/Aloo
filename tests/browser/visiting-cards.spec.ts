import { test, expect, type Page } from "@playwright/test";

const card = (page: Page) => page.locator("[data-card-preview]");
const logo = async (page: Page) => Buffer.from(await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 200; c.height = 100; const x = c.getContext("2d")!; x.fillStyle = "#c33"; x.fillRect(0, 0, 200, 100); return c.toDataURL("image/png").split(",")[1]; }), "base64");

test("fill, pick a design, add a logo and a scan code, then print ten to a sheet at true size", async ({ page }) => {
  await page.addInitScript(() => { window.print = () => { (window as unknown as { printed: number }).printed = 1; }; });
  await page.goto("/visiting-cards");
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  const print = page.getByRole("button", { name: "Print or save as PDF" });
  await expect(print).toBeDisabled();
  await page.getByLabel("Your name").fill("Ravi <b>Kumar</b>");
  await page.getByLabel("Shop or company").fill("Kumar Studio");
  await page.getByLabel("Phone number", { exact: true }).fill("98765 43210");
  await expect(card(page)).toContainText("Ravi <b>Kumar</b>");
  await expect(card(page).locator("b")).toHaveCount(0);
  await page.getByLabel("Logo (optional)").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: await logo(page) });
  await expect(card(page).getByRole("img", { name: "Logo" })).toBeVisible();
  await page.getByLabel("Design").selectOption({ index: 1 });
  expect(wasm).toEqual([]);
  await page.getByLabel("Add a code that saves this contact").check();
  await expect(card(page).getByRole("img", { name: "Contact code" })).toBeVisible();
  expect(wasm).toHaveLength(1);
  // Each square must stay large enough for an ordinary printer: at least 0.4 mm on a 23 mm code.
  const squares = Number((await card(page).getByRole("img", { name: "Contact code" }).getAttribute("viewBox"))!.split(" ")[2]);
  expect(23 / squares).toBeGreaterThan(0.4);
  await page.getByLabel("Your name").press("Enter");
  expect(await page.evaluate(() => (window as unknown as { printed?: number }).printed)).toBeUndefined();
  await print.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: number }).printed)).toBe(1);

  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
  const cards = page.locator("[data-print-card]");
  await expect(cards).toHaveCount(10);
  const [first, second] = [(await cards.nth(0).boundingBox())!, (await cards.nth(1).boundingBox())!], mm = 96 / 25.4;
  expect(Math.abs(first.width - 89 * mm)).toBeLessThan(1);
  expect(Math.abs(first.height - 51 * mm)).toBeLessThan(1);
  expect(Math.abs(second.x - first.x - 89 * mm)).toBeLessThan(1);
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
});

test("long details stay inside the card, sheets multiply, and it all fits a phone without keeping anything", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/visiting-cards");
  const sent: string[] = [];
  page.on("request", (request) => { if (/^http/.test(request.url()) && !/\/_astro\/|\.wasm$/.test(request.url())) sent.push(request.url()); });
  await page.getByLabel("Shop or company").fill("श्री वेंकटनरसिम्हाराजुवारिपेटा जनरल स्टोर एंड डिजिटल फोटो स्टूडियो");
  await page.getByLabel("Address").fill("Shop 14, First Floor, Laxmi Complex, Near the Old Bus Stand, Shivaji Nagar, Pune 411005, Maharashtra");
  await page.getByLabel("Email").fill("a.very.long.address.for.a.small.shop@example-stores.example.com");
  const inside = () => card(page).evaluate((element) => { const box = element.getBoundingClientRect(); return [...element.querySelectorAll("*")].every((child) => { const r = child.getBoundingClientRect(); return !r.width || (r.right <= box.right + 1 && r.bottom <= box.bottom + 1 && r.left >= box.left - 1 && r.top >= box.top - 1); }); });
  for (const index of [0, 1, 2]) { await page.getByLabel("Design").selectOption({ index }); await expect.poll(inside, { message: `design ${index}` }).toBe(true); }
  await page.getByLabel("Sheets").fill("3");
  await expect(page.getByText("30 cards on 3 sheets")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByText(/thick paper/i)).toBeVisible();
  expect(sent).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain("Laxmi");
});
