import { test, expect, type Page } from "@playwright/test";

const sheets = (page: Page) => page.locator("[data-label-sheet]");
const watchPrint = (page: Page) => page.addInitScript(() => { window.print = () => { (window as unknown as { printed: number }).printed = 1; }; });

test("address labels: preview, print at true size on A4, one PDF page per sheet", async ({ page }) => {
  await watchPrint(page);
  await page.goto("/labels");
  const print = page.getByRole("button", { name: "Print or save as PDF" });
  await expect(print).toBeDisabled();
  await page.getByLabel("Your list").fill("Asha <b>Sharma</b>\n12 MG Road\nPune 411001\n\nरवि कुमार\nदिल्ली 110001");
  await expect(page.getByText("2 labels on 1 sheet")).toBeVisible();
  await expect(sheets(page)).toHaveCount(1);
  await expect(sheets(page).first()).toContainText("Asha <b>Sharma</b>");
  await expect(sheets(page).locator("b")).toHaveCount(0);
  await page.getByLabel("Label size").selectOption({ label: await page.getByLabel("Label size").locator("option", { hasText: "24" }).first().innerText() });
  await page.getByLabel("Copies of each").fill("13");
  await expect(page.getByText("26 labels on 2 sheets")).toBeVisible();
  await print.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: number }).printed)).toBe(1);

  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { level: 1 })).toBeHidden();
  await expect(page.getByLabel("Your list")).toBeHidden();
  const first = (await page.locator("[data-label]").first().boundingBox())!, sheet = (await sheets(page).first().boundingBox())!;
  const mm = 96 / 25.4;
  expect(Math.abs(sheet.width - 210 * mm)).toBeLessThan(1);
  expect(Math.abs(first.width - 63.5 * mm)).toBeLessThan(1);
  expect(Math.abs(first.height - 33.9 * mm)).toBeLessThan(1);
  expect(Math.abs(first.x - sheet.x - 7.25 * mm)).toBeLessThan(1);
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
  const [, width, height] = pdf.match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/)!;
  expect(Math.abs(Number(width) - 595)).toBeLessThan(2);
  expect(Math.abs(Number(height) - 842)).toBeLessThan(2);
});

test("name stickers: one per line, start on a used sheet, own size, and long text shrinks to fit or says so", async ({ page }) => {
  await page.goto("/labels");
  await page.getByRole("radio", { name: "One label on each line" }).check();
  await page.getByLabel("Your list").fill("Asha\nRavi\nMeena");
  await expect(page.getByText("3 labels on 1 sheet")).toBeVisible();
  const label = page.locator("[data-label]").first();
  const before = (await label.boundingBox())!;
  await page.getByLabel("Start at label").fill("2");
  await expect.poll(async () => (await label.boundingBox())!.x).toBeGreaterThan(before.x);
  await page.getByLabel("Start at label").fill("999");
  await expect(page.getByText(/enter a label from 1 to/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeDisabled();
  await page.getByLabel("Start at label").fill("1");

  await page.getByLabel("Your list").fill("Venkatanarasimharajuvaripeta Subramaniam Lakshminarayanan");
  await expect.poll(() => label.evaluate((element) => element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1)).toBe(true);
  await page.getByRole("radio", { name: /empty line/i }).check();
  await page.getByLabel("Your list").fill(Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join("\n"));
  await expect(page.getByText(/label 1 .*too long/i)).toBeVisible();

  await page.getByLabel("Label size").selectOption("own");
  await page.getByLabel("Width (mm)").fill("300");
  await expect(page.getByText(/do not fit/i)).toBeVisible();
});

test("fits a phone; the list is not kept or sent", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/labels");
  const sent: string[] = [];
  page.on("request", (request) => { if (/^http/.test(request.url()) && !request.url().includes("/_astro/")) sent.push(request.url()); });
  await page.getByLabel("Your list").fill("Private Person\nSecret Road");
  await expect(sheets(page).first()).toContainText("Private Person");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByText(/plain paper first/i)).toBeVisible();
  expect(sent).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain("Private");
});
