import { test, expect } from "@playwright/test";
import { origin } from "../../playwright.config";
import { availableTools, getTool } from "../../packages/tool-registry/src/index";

test("homepage explains the product and search finds tools", async ({ page }) => {
  const wasm: string[] = [], foreign: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes(".wasm")) wasm.push(r.url());
    if (!r.url().startsWith(origin) && !r.url().startsWith("data:")) foreign.push(r.url());
  });
  await page.goto("/");
  await expect(page).toHaveTitle(/Alloo/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  const search = page.getByRole("searchbox");
  await search.fill("compress");
  await expect(page.getByRole("link", { name: /compress image/i }).first()).toBeVisible();
  await search.fill("50 kb");
  await expect(page.getByRole("link", { name: /compress image/i }).first()).toBeVisible();
  expect(wasm).toEqual([]);
  expect(foreign).toEqual([]);
});

test("search works from the keyboard: Enter opens the top result", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("searchbox").fill("compress");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/compress-image\/?$/);
});

test("most-used tools appear in the Your tools row, most used first", async ({ page }) => {
  await page.goto("/compress-image");
  await page.goto("/compress-image");
  await page.goto("/");
  const row = page.getByRole("navigation", { name: /your tools/i });
  await expect(row.getByRole("link").first()).toHaveText(/compress image/i);
});

for (const t of availableTools()) {
  test(`tool page loads: ${t.id}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const res = await page.goto(t.route);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(t.name);
    await expect(page.getByRole("region", { name: /related/i })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("adding a file to the home composer suggests tools for that file", async ({ page }) => {
  await page.goto("/");
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  await page.locator("input[type=file]").first().setInputFiles({ name: "scan.png", mimeType: "image/png", buffer: png });
  await expect(page.getByText("scan.png").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /compress image/i }).first()).toBeVisible();
  if (getTool("checksum")?.status === "available") await expect(page.getByRole("link", { name: /checksum/i }).first()).toBeVisible();
});

test("the chosen tool starts with the handed-over file", async ({ page }) => {
  test.skip(getTool("checksum")?.status !== "available", "checksum not built yet");
  await page.goto("/");
  await page.locator("input[type=file]").first().setInputFiles({ name: "check.txt", mimeType: "text/plain", buffer: Buffer.from("123456789") });
  await page.getByRole("link", { name: /checksum/i }).first().click();
  await expect(page).toHaveURL(/\/checksum/);
  await expect(page.getByText("cbf43926")).toBeVisible();
});

test("layout works on a narrow phone without horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of ["/", ...availableTools().map((t) => t.route)]) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(1);
  }
});

test("Your tools recovers from bad saved data", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("alloo:usage", "null"));
  await page.goto("/compress-image");
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: /your tools/i }).getByRole("link").first()).toHaveText(/compress image/i);
  await page.evaluate(() => localStorage.setItem("alloo:usage", "{not json"));
  await page.goto("/compress-image");
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: /your tools/i }).getByRole("link").first()).toHaveText(/compress image/i);
});

test("searching for a planned tool says it is coming, not just 'no match'", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("searchbox").fill("pdf pages to pictures");
  await expect(page.getByText(/coming soon: .*pdf to images/i).first()).toBeVisible();
});

test("Clear saved data removes tool counts and downloaded models, and nothing else", async ({ page }) => {
  await page.goto("/word-counter");
  await page.evaluate(async () => {
    for (const name of ["alloo-model-test", "alloo:test", "other-site-data"]) {
      await (await caches.open(name)).put("/x", new Response("x"));
    }
  });
  expect(await page.evaluate(() => localStorage.getItem("alloo:usage"))).not.toBeNull();
  await page.getByRole("button", { name: "Clear saved data" }).click();
  await expect(page.getByText("Saved data cleared.")).toBeVisible();
  expect(await page.evaluate(() => caches.keys())).toEqual(["other-site-data"]);
  expect(await page.evaluate(() => localStorage.getItem("alloo:usage"))).toBeNull();
});

test("Your tools ignores saved entries it can't use, and pages don't carry the whole tool list", async ({ page }) => {
  await page.goto("/word-counter");
  await page.evaluate(() => {
    const usage = JSON.parse(localStorage.getItem("alloo:usage")!);
    localStorage.setItem("alloo:usage", JSON.stringify({ ...usage, "//evil.example": { n: 99, t: 1, name: "Bad link" }, "sort-text": { n: 50, t: 1 }, "base64": null }));
  });
  await page.goto("/age-calculator");
  const links = page.getByRole("navigation", { name: /your tools/i }).getByRole("link");
  await expect(links).toHaveText(["Age calculator", "Word counter"]);
  await expect(links.nth(1)).toHaveAttribute("href", "/word-counter");
  expect(await page.content()).not.toContain("Unlock a file");
  // An entry saved before names were kept gets its name, and keeps its count, on the next visit.
  await page.goto("/sort-text");
  await expect(links).toHaveText(["Sort text", "Age calculator", "Word counter"]);
});
