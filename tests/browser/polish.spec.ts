import { test, expect, type Page } from "@playwright/test";

const wide = { width: 1280, height: 860 }, phone = { width: 360, height: 740 };
const photo = async (page: Page, name = "IMG_2041.jpg") => ({ name, mimeType: "image/jpeg", buffer: Buffer.from(await page.evaluate(() => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 900, height: 1200 }), g = canvas.getContext("2d")!;
  for (let i = 0; i < 3000; i++) { g.fillStyle = `hsl(${i * 37 % 360} 60% 50%)`; g.fillRect(i * 97 % 900, i * 61 % 1200, 40, 40); }
  return canvas.toDataURL("image/jpeg", .95).split(",")[1];
}), "base64") });
const ground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

test("the dark look is a choice: it stays on every page until it is switched off or cleared", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/");
  const light = await ground(page);
  const look = page.getByRole("switch", { name: "Dark look" });
  await expect(look).toHaveAttribute("aria-checked", "false");
  await look.click();
  await expect(look).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => ground(page)).not.toBe(light);
  const dark = await ground(page);
  await page.goto("/word-counter");
  await expect(look).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => ground(page)).toBe(dark);
  await look.press("Space");
  await expect.poll(() => ground(page)).toBe(light);
  await page.reload();
  await expect(look).toHaveAttribute("aria-checked", "false");
  expect(await ground(page)).toBe(light);
  await look.click();
  await page.getByRole("button", { name: "Clear saved data" }).click();
  await expect(look).toHaveAttribute("aria-checked", "false");
  await expect.poll(() => ground(page)).toBe(light);
});

test("a light page does not download the dark colours", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  await page.goto("/word-counter", { waitUntil: "networkidle" });
  expect(asked.filter((url) => /dark[^/]*\.css/.test(url))).toEqual([]);
});

test("typing makes the headline and shortcuts give way, and nothing below moves", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/");
  const top = () => page.locator("#all-tools").evaluate((all) => all.getBoundingClientRect().top + scrollY);
  const before = await top();
  const search = page.getByLabel("Search tools");
  await search.fill("photo kb");
  const first = page.locator("#matches a").first();
  await expect(first).toHaveAttribute("href", "/compress-image");
  await expect(page.locator(".tiles")).toBeHidden();
  expect(await top()).toBe(before);
  const [one, two] = [await first.boundingBox(), await page.locator("#matches a").nth(1).boundingBox()];
  expect(one!.height, "the best match is the biggest").toBeGreaterThan(two!.height);
  await search.fill("");
  await expect(page.locator(".tiles")).toBeVisible();
  await expect(page.locator("#matches")).toBeHidden();
  await search.fill("photo kb");
  await expect(first).toBeVisible();
  await search.press("Enter");
  await expect(page).toHaveURL(/\/compress-image/);
});

test("on a phone the search takes the screen, several tools fit above the keyboard, and Close leaves it", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 400 });
  await page.goto("/");
  await page.getByLabel("Search tools").fill("photo");
  const found = page.locator("#matches a");
  await expect(found.nth(3)).toBeVisible();
  const third = (await found.nth(2).boundingBox())!;
  expect(third.y + third.height).toBeLessThanOrEqual(400);
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByLabel("Search tools")).toHaveValue("");
  await expect(page.locator("#matches")).toBeHidden();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("every tool on the board has an icon of its own, and all of them exist", async ({ page }) => {
  await page.goto("/");
  const used = await page.locator("#all-tools .tool a").evaluateAll((links) => links.map((link) => [link.getAttribute("href")!, link.querySelector("use")!.getAttribute("href")!]));
  expect(used.length).toBeGreaterThan(100);
  const file = await (await page.request.get(used[0][1].split("#")[0])).text();
  for (const [route, icon] of used) {
    expect(icon.split("#")[1], route).toBe(route.slice(1));
    expect(file, route).toContain(`id="${route.slice(1)}"`);
  }
  await page.goto("/merge-pdf");
  expect(await page.locator(".title .ico use").evaluate((use: SVGUseElement) => use.getBBox().width)).toBeGreaterThan(5);
});

test("a kind of tool shows on its own, from the side or its address", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/");
  const board = page.locator("#all-tools");
  await page.getByRole("complementary").getByRole("link", { name: "PDFs" }).click();
  await expect(board.getByRole("link", { name: "Merge PDFs" })).toBeInViewport();
  await expect(board.getByRole("link", { name: "Compress image" })).toBeHidden();
  await board.getByRole("link", { name: "Show all tools" }).click();
  await expect(board.getByRole("link", { name: "Compress image" })).toBeVisible();
  await page.goBack();
  await expect(board.getByRole("link", { name: "Compress image" })).toBeHidden();
});

test("an added photo is shown beside what can be done with it, without scrolling", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/");
  await page.getByLabel("Add a file").setInputFiles(await photo(page));
  await expect(page.locator("#file-details canvas")).toBeInViewport({ ratio: 1 });
  for (const link of await page.locator("#matches a").all()) await expect(link).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Remove IMG_2041.jpg" }).click();
  await expect(page.locator("#file-details canvas")).toHaveCount(0);
  await expect(page.locator(".tiles")).toBeVisible();
});

test("search is one box: the field draws no border of its own, and the box shows it is in use", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/");
  const search = page.getByLabel("Search tools");
  const shadow = () => page.locator(".composer").evaluate((box) => { const style = getComputedStyle(box); return style.boxShadow + style.outline + style.borderColor; });
  const before = await shadow();
  await search.click();
  expect(await search.evaluate((field) => { const style = getComputedStyle(field); return [style.outlineStyle, style.borderTopWidth, style.boxShadow, style.backgroundColor]; })).toEqual(["none", "0px", "none", "rgba(0, 0, 0, 0)"]);
  await expect.poll(shadow).not.toBe(before);
});

test("the added file sits in the search box, and typing narrows what can be done with it", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/");
  await page.getByLabel("Add a file").setInputFiles(await photo(page));
  await expect(page.locator(".composer #file-details canvas")).toBeVisible();
  const choices = page.locator("#matches a");
  await expect(choices).toHaveCount(6);
  await page.getByLabel("Search tools").fill("pdf");
  await expect(choices.first()).toContainText("PDF");
  const routes = await choices.evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  expect(routes).toContain("/images-to-pdf");
  expect(routes, "takes PDFs, not photos").not.toContain("/merge-pdf");
  await expect(page.locator(".composer #file-details canvas")).toBeVisible();
  await page.locator('#matches a[href="/images-to-pdf"]').click();
  await expect(page).toHaveURL(/images-to-pdf/);
  await expect(page.locator("main").getByText(/IMG_2041\.jpg/).first()).toBeVisible();
});

test("the list is never empty between letters", async ({ page }) => {
  await page.setViewportSize(wide);
  await page.goto("/");
  const search = page.getByLabel("Search tools");
  await search.pressSequentially("p");
  await expect(page.locator("#matches a").first()).toBeVisible();
  await page.evaluate(() => { const list = document.querySelector("#matches")!, seen = (window as unknown as { empty: number }); seen.empty = 0; const look = () => { if (!list.children.length || (list as HTMLElement).hidden) seen.empty++; requestAnimationFrame(look); }; look(); });
  await search.pressSequentially("hoto kb", { delay: 45 });
  await expect(page.locator("#matches a").first()).toHaveAttribute("href", "/compress-image");
  expect(await page.evaluate(() => (window as unknown as { empty: number }).empty)).toBe(0);
});

for (const first of ["straight away", "after pressing the search field"]) {
  test(`on a phone, a choice for the added photo opens when it is pressed ${first}`, async ({ page }) => {
    await page.setViewportSize(phone);
    await page.goto("/");
    await page.getByLabel("Add a file").setInputFiles(await photo(page));
    const choice = page.locator('#matches a[href="/compress-image"]');
    await expect(choice).toBeVisible();
    if (first !== "straight away") await page.getByLabel("Search tools").click();
    const before = await choice.boundingBox();
    // A slow press, as with a finger: the choice stays under it.
    await choice.click({ delay: 150 });
    await expect(page, JSON.stringify(before)).toHaveURL(/compress-image/);
    await expect(page.locator("main").getByText(/IMG_2041\.jpg/).first()).toBeVisible();
  });
}

test("a broken photo still offers what to do", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Add a file").setInputFiles({ name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff]) });
  await expect(page.locator("#file-details .ico")).toBeVisible();
  await expect(page.locator("#matches a")).toHaveCount(6);
});

for (const [size, viewport] of [["computer", { width: 1366, height: 720 }], ["phone", phone]] as const) {
  test(`when a photo is done, Download is on the screen and the settings come after it (${size})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/compress-image");
    await page.locator("#images").setInputFiles(await photo(page));
    await page.getByTestId("action").click();
    const download = page.locator("main").getByRole("link", { name: "Download", exact: true });
    await expect(page.getByLabel("Compare before and after")).toBeVisible();
    await expect(download).toBeInViewport({ ratio: 1 });
    expect((await download.boundingBox())!.y).toBeLessThan((await page.getByText("Compression settings").boundingBox())!.y);
    expect(await download.evaluate((link) => Boolean(link.compareDocumentPosition(document.querySelector("main fieldset")!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  });
}

test("on a phone, the reason a photo did not work is on the screen", async ({ page }) => {
  await page.setViewportSize(phone);
  await page.goto("/compress-image");
  await page.locator("#images").setInputFiles({ name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff]) });
  await page.getByTestId("action").click();
  await expect(page.getByText("This photo could not be opened")).toBeInViewport({ ratio: 1 });
});

test("fields are easy to press and nothing runs off a small screen", async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize(phone);
  for (const id of ["compress-image", "photo-for-forms", "merge-pdf", "age-calculator", "id-card-print", "gst-calculator", "qr-code-generator", "passport-photo-sheet", "password-generator", "resume-maker", "sign-pdf", "split-pdf"]) {
    await page.goto("/" + id);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), id).toBeLessThanOrEqual(1);
    const small = await page.locator("main").evaluate((main) => [...main.querySelectorAll<HTMLElement>("input:not([type=file], [type=range], .sr-only), select, button")].filter((field) => field.offsetWidth).map((field) => {
      const line = field.closest("label")?.contains(field) && /checkbox|radio/.test((field as HTMLInputElement).type) ? field.closest("label")! : field;
      return [field.id || field.textContent, Math.round(line.getBoundingClientRect().height)] as const;
    }).filter(([, height]) => height < 44));
    expect(small, id).toEqual([]);
  }
});
