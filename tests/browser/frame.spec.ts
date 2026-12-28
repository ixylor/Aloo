import { test, expect, type Page } from "@playwright/test";

const wide = { width: 1280, height: 860 }, phone = { width: 360, height: 740 };
const pinned = (page: Page) => page.getByRole("navigation", { name: "Pinned" });
const names = (page: Page) => pinned(page).getByRole("link").allTextContents().then((all) => all.map((text) => text.trim()));
const setPins = (page: Page, pins: unknown) => page.evaluate((value) => localStorage.setItem("alloo:pins", typeof value === "string" ? value : JSON.stringify(value)), pins);
const three = [["compress-image", "Compress image", "images"], ["merge-pdf", "Merge PDFs", "pdf"], ["zip-files", "Zip files", "files"]];

for (const [size, viewport] of [["computer", wide], ["phone", phone]] as const) {
  test(`pin a tool from its own page, find it on every page, unpin it (${size})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/compress-image");
    const pin = page.locator("main").getByTitle("Pin Compress image", { exact: true });
    await pin.click();
    await expect(page.locator("main").getByTitle("Unpin Compress image", { exact: true })).toBeVisible();
    await expect(pinned(page).getByRole("link", { name: "Compress image" })).toHaveAttribute("aria-current", "page");
    await page.goto("/word-counter");
    await pinned(page).getByRole("link", { name: "Compress image" }).click();
    await expect(page).toHaveURL(/\/compress-image/);
    await page.locator("main").getByTitle("Unpin Compress image", { exact: true }).click();
    await expect(pinned(page)).toBeHidden();
    await page.goto("/");
    await expect(pinned(page)).toBeHidden();
  });
}

test("pin from the list on the homepage with the keyboard; a pinned tool is not repeated under Your tools", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/word-counter"); await page.goto("/sort-text"); await page.goto("/");
  const yours = page.getByRole("navigation", { name: "Your tools" });
  await expect(yours.getByRole("link")).toHaveText(["Sort text", "Word counter"]);
  const pin = page.locator("#all-tools").getByTitle("Pin Word counter", { exact: true });
  await pin.focus(); await page.keyboard.press("Enter");
  expect(await names(page)).toEqual(["Word counter"]);
  await expect(yours.getByRole("link")).toHaveText(["Sort text"]);
  await expect(page.locator("#all-tools").getByTitle("Unpin Word counter", { exact: true })).toBeFocused();
});

test("change the order without dragging; focus stays with the tool being moved", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/"); await setPins(page, three); await page.reload();
  expect(await names(page)).toEqual(["Compress image", "Merge PDFs", "Zip files"]);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("button", { name: "Move Zip files up" }).press("Enter");
  await expect(page.getByRole("button", { name: "Move Zip files up" })).toBeFocused();
  await expect(page.getByText("Zip files is now 2 of 3.")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Move Zip files down" })).toBeFocused();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect.poll(() => names(page)).toEqual(["Zip files", "Compress image", "Merge PDFs"]);
  await page.goto("/word-counter");
  expect(await names(page)).toEqual(["Zip files", "Compress image", "Merge PDFs"]);
});

test("eight pins at most, and it says so", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/"); await setPins(page, ["compress-image", "resize-image", "convert-image", "crop-image", "merge-pdf", "split-pdf", "zip-files", "word-counter"].map((id) => [id, id, "images"])); await page.reload();
  await page.locator("#all-tools").getByTitle("Pin Sort text", { exact: true }).click();
  await expect(page.getByText("You can pin 8 tools. Unpin one first.")).toBeVisible();
  await expect(pinned(page).getByRole("link")).toHaveCount(8);
});

test("pins that can't be used are ignored, and nothing saved can become a link elsewhere", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/");
  for (const bad of ["null", "{oops", "7", JSON.stringify([["//evil.example", "Bad", "images"], ["javascript:x", "Bad", "pdf"], ["zip-files"], null, ["merge-pdf", "<img src=x onerror=alert(1)>", "pdf"]])]) {
    await setPins(page, bad); await page.reload();
    const links = await pinned(page).getByRole("link").evaluateAll((all) => all.map((link) => link.getAttribute("href")));
    expect(links.every((href) => /^\/[a-z\d-]+$/.test(href!)), bad).toBe(true);
    await expect(page.locator("img[src=x]")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
});

test("the hint shows once, and Clear saved data removes the pins", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/");
  const hint = page.getByText("Use a tool often? Press its pin and it stays here.");
  await expect(hint).toBeVisible();
  await page.getByRole("button", { name: "Hide this" }).click();
  await page.reload(); await expect(hint).toBeHidden();
  await setPins(page, three); await page.reload(); await expect(pinned(page)).toBeVisible();
  await page.getByRole("button", { name: "Clear saved data" }).click();
  await expect(page.getByText("Saved data cleared.")).toBeVisible();
  await expect(pinned(page)).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("alloo:pins"))).toBeNull();
});

test("a kind of tool opens in the side on a tool page, where its tools can be opened and pinned", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/word-counter");
  expect(await page.content()).not.toContain("Join file parts");
  const side = page.getByRole("complementary");
  await side.locator("summary", { hasText: "Files" }).click();
  await expect(side.getByRole("link", { name: "Join file parts" })).toBeVisible();
  await side.getByTitle("Pin Join file parts", { exact: true }).click();
  expect(await names(page)).toEqual(["Join file parts"]);
  await side.locator("summary", { hasText: "PDFs" }).click();
  await expect(side.getByRole("link", { name: "Split PDF" })).toBeVisible();
  await expect(side.getByRole("link", { name: "Zip files" })).toBeHidden();
});

test("on a phone the kinds are behind Menu, and pins and most-used tools are in reach without it", async ({ page }) => {
  await page.setViewportSize(phone);
  await page.goto("/"); await setPins(page, three); await page.goto("/word-counter");
  await expect(pinned(page).getByRole("link")).toHaveCount(3);
  await expect(page.getByRole("navigation", { name: "Your tools" }).getByRole("link")).toHaveText(["Word counter"]);
  expect((await page.locator("main").boundingBox())!.y, "the page starts near the top").toBeLessThan(135);
  const menu = page.getByRole("button", { name: "Menu" });
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await menu.click();
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("complementary").locator("summary", { hasText: "PDFs" }).click();
  await expect(page.getByRole("complementary").getByRole("link", { name: "Split PDF" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
});

test("pages use the whole width of a big screen", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  for (const path of ["/", "/compress-image", "/word-counter"]) {
    await page.goto(path);
    expect((await page.locator("main").boundingBox())!.width, path).toBeGreaterThan(1550);
  }
});

test("adding a photo asks what to do with it, with the most useful first and the rest under More tools", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Add a file").setInputFiles({ name: "IMG_2041.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  await expect(page.getByText("What do you want to do with this photo?")).toBeVisible();
  const choices = page.locator("#matches").getByRole("link");
  await expect(choices).toHaveCount(6);
  expect(await choices.evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual(["/photo-for-forms", "/compress-image", "/images-to-pdf", "/resize-image", "/convert-image", "/remove-background"]);
  await page.getByRole("button", { name: "More tools" }).click();
  expect(await choices.count()).toBeGreaterThan(15);
  await expect(page.locator('#matches a[href="/id-card-print"]')).toContainText("Opens without the file. It is never stored.");
  await page.getByRole("button", { name: "Remove IMG_2041.jpg" }).click();
  await expect(page.locator("#matches")).toBeHidden();
  await page.getByLabel("Add a file").setInputFiles({ name: "form.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7") });
  await expect(page.getByText("What do you want to do with this PDF?")).toBeVisible();
  await expect(choices.first()).toHaveAttribute("href", "/compress-pdf");
});

test("people find tools in their own words", async ({ page }) => {
  await page.goto("/");
  for (const [say, href] of [["photo kb kam", "/compress-image"], ["फोटो का साइज कम", "/compress-image"], ["resume banana", "/resume-maker"], ["pdf jodna", "/merge-pdf"], ["aadhaar print", "/id-card-print"], ["passport size photo", "/passport-photo-sheet"]]) {
    await page.getByLabel("Search tools").fill(say);
    await expect(page.locator("#matches a").first(), say).toHaveAttribute("href", href);
  }
  await page.getByLabel("Search tools").fill("zzzqqq");
  await expect(page.getByText(/Nothing found/)).toBeVisible();
});

test("arrow keys move between the search box and the tools found", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Search tools").fill("merge pdf");
  const found = page.locator("#matches a");
  await expect(found.first()).toBeVisible();
  await page.keyboard.press("ArrowDown"); await expect(found.first()).toBeFocused();
  await page.keyboard.press("ArrowUp"); await expect(page.getByLabel("Search tools")).toBeFocused();
});

test("paper gets the tool, not the sidebar, footer or related tools", async ({ page }) => {
  await page.setViewportSize(wide);
  for (const path of ["/cash-counter", "/emi-calculator", "/word-counter"]) {
    await page.goto(path);
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("complementary"), path).toBeHidden();
    await expect(page.getByRole("link", { name: "Licences" }), path).toBeHidden();
    await expect(page.getByRole("region", { name: "Related tools" }), path).toBeHidden();
    await expect(page.locator("main fieldset, main textarea").first(), path).toBeVisible();
    expect((await page.locator("main").boundingBox())!.x, path).toBeLessThan(20);
    await page.emulateMedia({ media: "screen" });
  }
});

test("the colours are the same on a device set to dark", async ({ page }) => {
  await page.setViewportSize(wide);
  const colours = () => page.evaluate(() => [document.body, document.querySelector("main")!, document.querySelector("main h1")!].flatMap((element) => [getComputedStyle(element).color, getComputedStyle(element).backgroundColor]));
  for (const path of ["/", "/compress-image"]) {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(path);
    const light = await colours();
    await page.emulateMedia({ colorScheme: "dark" });
    expect(await colours(), path).toEqual(light);
  }
});

test("dark mode and reduced motion hold up", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.setViewportSize(wide);
  for (const path of ["/", "/compress-image"]) {
    await page.goto(path);
    if (path === "/") await page.getByRole("switch", { name: "Dark look" }).click();
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe("rgb(240, 241, 246)");
    const moving = await page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running" && Number(animation.effect?.getComputedTiming().duration) > 1).length);
    expect(moving, path).toBe(0);
    const [ink, paper] = await page.locator(path === "/" ? "#all-tools > h2" : "main h1").evaluate((heading) => { const sum = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).reduce((total, part) => total + Number(part), 0); return [sum(getComputedStyle(heading).color), sum(getComputedStyle(document.body).backgroundColor)]; });
    expect(ink - paper, path).toBeGreaterThan(300);
    // On the homepage the headline is dark on the marigold panel in both looks.
    if (path === "/") expect(await page.locator("main h1").evaluate((heading) => { const sum = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).reduce((total, part) => total + Number(part), 0); return sum(getComputedStyle(heading.closest(".hero")!).backgroundColor) - sum(getComputedStyle(heading).color); })).toBeGreaterThan(300);
  }
});

test.describe("without scripts", () => {
  test.use({ javaScriptEnabled: false });
  test("every tool can be found, and no button is shown that would do nothing", async ({ page }) => {
    await page.setViewportSize(phone);
    await page.goto("/");
    await expect(page.locator("#all-tools").getByRole("link", { name: "Merge PDFs" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Pin|Unpin|Edit|Menu)/ })).toHaveCount(0);
    await page.goto("/word-counter");
    await expect(page.getByRole("link", { name: "PDFs", exact: true })).toHaveAttribute("href", "/#pdf");
  });
});
