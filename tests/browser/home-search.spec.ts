import { test, expect } from "@playwright/test";

test("the search words load on first use, and typing fast then Enter still opens the tool", async ({ page }) => {
  const loaded: string[] = [];
  page.on("request", (request) => { if (request.url().includes("home-index")) loaded.push(request.url()); });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(loaded).toEqual([]);
  await page.route("**/home-index*", async (route) => { await new Promise((done) => setTimeout(done, 600)); await route.continue(); });
  await page.getByLabel("Search tools").fill("compress image");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/compress-image/);
  expect(loaded).toHaveLength(1);
});

test("if the search words can't load, it says so and the list still works", async ({ page }) => {
  await page.goto("/");
  await page.route("**/home-index*", (route) => route.abort());
  await page.getByLabel("Search tools").fill("merge");
  await expect(page.getByText(/Search could not load/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Merge PDFs" }).first()).toBeVisible();
});

test("a file added on the homepage goes to a tool clicked in the main list, even before the matches appear", async ({ page }) => {
  await page.route("**/home-index*", async (route) => { await new Promise((done) => setTimeout(done, 700)); await route.continue(); });
  await page.goto("/");
  await page.locator("#home-file").setInputFiles({ name: "hello.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await page.locator("#all-tools").getByRole("link", { name: "File checksum" }).click();
  await expect(page).toHaveURL(/\/checksum/);
  await expect(page.locator("main")).toContainText("hello.txt");
});

test("a tool that can't take the file just opens, without the file", async ({ page }) => {
  await page.goto("/");
  await page.locator("#home-file").setInputFiles({ name: "hello.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await page.locator("#all-tools").getByRole("link", { name: "GST calculator" }).click();
  await expect(page).toHaveURL(/\/gst-calculator/);
});
