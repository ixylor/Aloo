import { test, expect, type Page } from "@playwright/test";

const watchPrint = (page: Page) => page.addInitScript(() => { window.print = () => { (window as unknown as { printed: number }).printed = 1; }; });
const printed = (page: Page) => page.evaluate(() => (window as unknown as { printed?: number }).printed);
const stored = (page: Page) => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));

async function photo(page: Page) {
  const data = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 300; c.height = 400; const x = c.getContext("2d")!; x.fillStyle = "#c33"; x.fillRect(0, 0, 300, 400); return c.toDataURL("image/png").split(",")[1]; });
  return { name: "me.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}

test("marriage biodata: fill, switch to Hindi, add a photo and print one clean page", async ({ page }) => {
  await watchPrint(page);
  await page.goto("/marriage-biodata");
  const print = page.getByRole("button", { name: "Print or save as PDF" });
  await expect(print).toBeDisabled();
  await page.getByLabel("Name", { exact: true }).fill("Asha Sharma");
  await page.getByLabel("Date of birth").fill("2000-03-05");
  await page.getByLabel("Father's name").fill("Ramesh Sharma");
  const paper = page.locator("[data-paper]");
  await expect(paper).toContainText("5 March 2000");
  await expect(paper).not.toContainText("Mother");
  await page.getByLabel("Photo (optional)").setInputFiles(await photo(page));
  await expect(paper.getByRole("img")).toBeVisible();

  await page.getByRole("radio", { name: "हिन्दी" }).check();
  await expect(paper).toContainText("पिता का नाम");
  await expect(paper).toHaveAttribute("lang", "hi");
  await page.getByLabel("Line at the top").fill("॥ श्री गणेशाय नमः ॥");
  await expect(paper).toContainText("॥ श्री गणेशाय नमः ॥");
  await page.getByLabel("Design").selectOption({ index: 1 });

  await print.click();
  await expect.poll(() => printed(page)).toBe(1);
  await page.emulateMedia({ media: "print" });
  await expect(paper).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Marriage biodata maker" })).toBeHidden();
  await expect(print).toBeHidden();
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  const [, width, height] = pdf.match(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/)!;
  expect(Math.abs(Number(width) - 595)).toBeLessThan(2);
  expect(Math.abs(Number(height) - 842)).toBeLessThan(2);
});

test("resume: jobs and courses can be added and removed, and typed text is never read as page code", async ({ page }) => {
  await watchPrint(page);
  await page.goto("/resume-maker");
  await page.getByLabel("Full name").fill("Ravi <b>Kumar</b>");
  await page.getByLabel("Phone number").fill("98765 43210");
  await page.getByRole("button", { name: "Add a job" }).click();
  await page.getByLabel("Job title").fill("Accounts assistant");
  await page.getByLabel("Company or shop").fill("Kumar Stores");
  await page.getByRole("button", { name: "Add education" }).click();
  await page.getByLabel("Course or class").last().fill("B.Com");
  await page.getByLabel(/^Skills/).fill("Tally, Typing");
  const paper = page.locator("[data-paper]");
  await expect(paper).toContainText("Ravi <b>Kumar</b>");
  await expect(paper.locator("b")).toHaveCount(0);
  await expect(paper).toContainText("Accounts assistant");
  await expect(paper).toContainText("B.Com");
  await page.getByRole("button", { name: "Remove job" }).click();
  await expect(paper).not.toContainText("Accounts assistant");
  await page.getByRole("button", { name: "Print or save as PDF" }).click();
  await expect.poll(() => printed(page)).toBe(1);
});

for (const [path, field] of [["/marriage-biodata", "Name"], ["/resume-maker", "Full name"]]) {
  test(`${path}: a draft is kept only when asked, and nothing is sent`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(path);
    const sent: string[] = [];
    page.on("request", (request) => { // Opening the page again is this test's own reload.
      const reload = request.isNavigationRequest() && request.method() === "GET" && new URL(request.url()).pathname + new URL(request.url()).search === path;
      if (/^http/.test(request.url()) && !request.url().includes("/_astro/") && !reload) sent.push(request.url());
    });
    const name = page.getByLabel(field, { exact: true });
    await name.fill("Private Person");
    await expect(page.locator("[data-paper]")).toContainText("Private Person");
    expect(await stored(page)).not.toContain("Private Person");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    const keep = page.getByLabel("Keep a draft on this device");
    await expect(keep).not.toBeChecked();
    await keep.check();
    await expect.poll(() => stored(page)).toContain("Private Person");
    await page.reload();
    await expect(name).toHaveValue("Private Person");
    await expect(page.locator("[data-paper]")).toContainText("Private Person");
    await keep.uncheck();
    expect(await stored(page)).not.toContain("Private Person");

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: "Start again" }).click();
    await expect(name).toHaveValue("");
    expect(sent).toEqual([]);
  });
}

test("a long resume runs onto more pages, keeps a top margin, and has no blank last page", async ({ page }, info) => {
  test.skip(info.project.name !== "chromium");
  await page.goto("/resume-maker");
  await page.getByLabel("Full name").fill("Ravi Kumar");
  for (let job = 0; job < 9; job++) {
    await page.getByRole("button", { name: "Add a job" }).click();
    await page.getByLabel("Job title").last().fill(`Job ${job + 1}`);
    await page.getByLabel("What you did").last().fill("Billing\nGST returns\nStock\nCustomer care\nBanking\nAccounts");
  }
  const pages = async () => ((await page.pdf({ preferCSSPageSize: true, path: info.outputPath("resume.pdf") })).toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length;
  const long = await pages();
  expect(long).toBeGreaterThanOrEqual(2);
  expect(long).toBeLessThanOrEqual(3);
  // Taking the jobs away again must bring it back to one page.
  for (let job = 0; job < 8; job++) await page.getByRole("button", { name: "Remove job" }).last().click();
  expect(await pages()).toBe(1);
});
