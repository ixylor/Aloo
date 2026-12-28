import { test, expect } from "@playwright/test";

const phone = { width: 360, height: 740 };
const asked = (page: import("@playwright/test").Page) => { const urls: string[] = []; page.on("request", (request) => urls.push(request.url())); return urls; };

test("a page that is not there says 404 once, shows the potato and leads home", async ({ page }) => {
  await page.setViewportSize(phone);
  await page.goto("/404.html");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page is not here.");
  await expect(page.getByRole("img", { name: "404", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByText("All we found was this aloo.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.locator("main").getByRole("link", { name: "Go to the homepage" }).click();
  await expect(page.getByLabel("Search tools")).toBeVisible();
});

test("the potato keeps still for people who ask for less movement", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/404.html");
  expect(await page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running" && Number(animation.effect?.getComputedTiming().duration) > 1).length)).toBe(0);
});

test("a photo that cannot be opened gets the potato, after the reason and the button", async ({ page }) => {
  await page.setViewportSize(phone);
  const urls = asked(page);
  await page.goto("/compress-image", { waitUntil: "networkidle" });
  expect(urls.filter((url) => /potato|sorry/.test(url)), "nothing extra before an error").toEqual([]);
  await page.locator("#images").setInputFiles({ name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff]) });
  await page.getByTestId("action").click();
  const potato = page.locator(".sorry img");
  await expect(potato).toBeVisible();
  await expect.poll(() => potato.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  const again = page.getByRole("button", { name: "Choose another photo" });
  await expect(again).toBeInViewport({ ratio: 1 });
  expect((await again.boundingBox())!.y).toBeLessThan((await potato.boundingBox())!.y);
  await expect(page.locator(".sorry")).toHaveCount(1);
});

test("no potato for a size that could not be met", async ({ page }) => {
  await page.goto("/compress-image");
  const noisy = Buffer.from(await page.evaluate(() => { const canvas = Object.assign(document.createElement("canvas"), { width: 1600, height: 1600 }), g = canvas.getContext("2d")!, d = g.createImageData(1600, 1600); let s = 7; for (let i = 0; i < d.data.length; i++) { s = s * 1103515245 + 12345 & 0x7fffffff; d.data[i] = i % 4 === 3 ? 255 : s >> 16; } g.putImageData(d, 0, 0); return canvas.toDataURL("image/jpeg", .9).split(",")[1]; }), "base64");
  await page.locator("#images").setInputFiles({ name: "noise.jpg", mimeType: "image/jpeg", buffer: noisy });
  await page.getByLabel("Target size").fill("2 KB");
  await page.getByTestId("action").click();
  await expect(page.locator('main .result:not([hidden])').first()).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".sorry")).toHaveCount(0);
});
