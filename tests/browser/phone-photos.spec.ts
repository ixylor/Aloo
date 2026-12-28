import { test, expect, type Page } from "@playwright/test";

const phone = { width: 390, height: 760 };
const photo = async (page: Page, width = 900, height = 1200, name = "photo.jpg") => ({ name, mimeType: "image/jpeg", buffer: Buffer.from(await page.evaluate(([w, h]) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h }), g = canvas.getContext("2d")!;
  g.fillStyle = "#9bc"; g.fillRect(0, 0, w, h); g.fillStyle = "#e11"; g.fillRect(0, 0, w / 4, h / 8);
  return canvas.toDataURL("image/jpeg", .92).split(",")[1];
}, [width, height]), "base64") });
/** A 50 megapixel photo as heavy as one from a phone: the end of a JPG may hold anything. */
const large = async (page: Page) => { const small = await photo(page, 6120, 8160, "phone.jpg"); return { ...small, buffer: Buffer.concat([small.buffer, Buffer.alloc(3_000_000)]) }; };
const heic = { name: "IMG_0001.HEIC", mimeType: "image/heic", buffer: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(200)]) };
const add = (page: Page, files: Parameters<ReturnType<Page["locator"]>["setInputFiles"]>[0]) => page.locator("#images").setInputFiles(files);
const action = (page: Page) => page.getByTestId("action").first();
const download = (page: Page) => page.locator("main").getByRole("link", { name: "Download", exact: true });
const shape = async (page: Page) => page.locator("main .result").first().innerText();

test.beforeEach(async ({ page }) => { await page.setViewportSize(phone); });

test("resize: a 50 megapixel phone photo opens, and one side follows the other", async ({ page }) => {
  test.setTimeout(60000);
  await page.goto("/resize-image");
  const file = await large(page);
  await expect(page.locator("#resize-help")).toContainText("Add a photo first");
  await add(page, file);
  const width = page.getByLabel("Width"), height = page.getByLabel("Height");
  await expect(width).toHaveValue(/^48\d\d$/, { timeout: 20000 });
  await expect(page.locator("#resize-help")).toBeHidden();
  await expect(page.getByText(/very large \(50 megapixels\)/)).toBeVisible();
  await expect(action(page)).toBeEnabled();
  await height.fill("400");
  await expect(width).toHaveValue("300");
  await width.fill("600");
  await expect(height).toHaveValue("800");
  await action(page).click();
  await expect(download(page)).toBeVisible({ timeout: 20000 });
  expect(await shape(page)).toContain("600 × 800");
});

for (const id of ["compress-image", "convert-image", "crop-image", "rotate-flip-image", "photo-for-forms"]) {
  test(`${id}: opens a 50 megapixel photo`, async ({ page }) => {
    test.setTimeout(60000);
    await page.goto("/" + id);
    await add(page, await large(page));
    if (id === "rotate-flip-image") { await expect(page.locator(".turn-preview img")).toBeVisible({ timeout: 20000 }); await page.getByRole("button", { name: "Turn right" }).click(); }
    await expect(action(page)).toBeEnabled({ timeout: 20000 });
    await action(page).click();
    await expect(page.locator("main").getByRole("link", { name: /^Download/ }).first()).toBeVisible({ timeout: 30000 });
    await expect(page.locator('main [data-state="error"]')).toHaveCount(0);
  });
}

for (const id of ["resize-image", "rotate-flip-image", "signature-cleaner", "images-to-pdf"]) {
  test(`${id}: an HEIC photo is explained, on the screen`, async ({ page }) => {
    await page.goto("/" + id);
    await add(page, heic);
    if (id === "images-to-pdf") await action(page).click();
    await expect(page.getByText(/This is an HEIC photo/).first()).toBeInViewport();
    await expect(page.getByText(/Most Compatible/).first()).toBeVisible();
  });
}

test("resize: the reason stands beside the boxes when a photo can't be used", async ({ page }) => {
  await page.goto("/resize-image");
  await add(page, { name: "notes.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") });
  await expect(page.locator("#resize-help")).toContainText("could not be opened");
});

test("rotate: the large picture turns with the choice and stays inside its place", async ({ page }) => {
  await page.goto("/rotate-flip-image");
  await add(page, await photo(page));
  const picture = page.locator("[data-selected] canvas"), place = page.locator(".stage");
  await expect(picture).toBeVisible();
  await expect(page.getByText("Choose how to turn the photo first.")).toBeVisible();
  const before = (await picture.boundingBox())!;
  await page.getByRole("button", { name: "Turn right" }).click();
  await expect.poll(async () => { const box = (await picture.boundingBox())!; return box.width > box.height; }).toBe(true);
  expect(before.height).toBeGreaterThan(before.width);
  const inside = (await picture.boundingBox())!, around = (await place.boundingBox())!;
  expect(inside.x).toBeGreaterThanOrEqual(around.x);
  expect(inside.x + inside.width).toBeLessThanOrEqual(around.x + around.width + 1);
  // The same as the finished photo: turned right, then flipped, the red corner is at the top left again.
  await page.getByRole("button", { name: "Flip sideways" }).click();
  expect(await picture.evaluate((canvas) => { const { a, b, c, d } = new DOMMatrix(getComputedStyle(canvas).transform); return [a, b, c, d].map((value) => Math.sign(Math.round(value * 100)) + 0); }))
    .toEqual(await page.locator(".turn-preview img").evaluate((image) => { const style = getComputedStyle(image), { a, b, c, d } = new DOMMatrix(`rotate(${style.rotate === "none" ? "0deg" : style.rotate}) scale(${style.scale === "none" ? 1 : style.scale.split(" ").join(",")})`); return [a, b, c, d].map((value) => Math.sign(Math.round(value * 100)) + 0); }));
});

for (const [id, says] of [["adjust-image", "Move a slider first."], ["meme-maker", "Write your words first."], ["blur-background", "Press Find the person first."]] as const) {
  test(`${id}: says what is missing`, async ({ page }) => {
    await page.goto("/" + id);
    await add(page, await photo(page));
    await expect(page.getByText(says)).toBeVisible();
    await expect(action(page)).toBeDisabled();
  });
}

test("several photos stay small, so the results are not far away", async ({ page }) => {
  await page.goto("/convert-image");
  await add(page, [await photo(page), await photo(page, 1200, 900, "b.jpg"), await photo(page, 900, 900, "c.jpg")]);
  await expect(page.locator("[data-selected] canvas").nth(2)).toBeVisible();
  expect((await page.locator(".stage").boundingBox())!.height).toBeLessThan(420);
});

test("no button is cut off on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const id of ["crop-image", "timer", "compress-image", "compress-pdf", "photo-dpi"]) {
    await page.goto("/" + id);
    if (id === "crop-image") { await add(page, await photo(page)); await expect(page.getByRole("button", { name: "Square 1:1" })).toBeVisible(); }
    expect(await page.locator("main button").evaluateAll((all) => all.filter((button) => (button as HTMLElement).offsetWidth && button.textContent!.trim() && button.scrollWidth > button.clientWidth + 1).map((button) => button.textContent)), id).toEqual([]);
  }
});

test("small things: a new number of UUIDs, two decimals, one mile, and names without apostrophes", async ({ page }) => {
  await page.goto("/uuid-generator");
  await page.locator("#uuid-count").fill("5");
  await expect.poll(async () => (await page.locator("#uuids").innerText()).trim().split("\n").length).toBe(5);
  await page.goto("/marks-percentage");
  const boxes = page.locator("#subject-rows input");
  await boxes.nth(0).fill("125"); await boxes.nth(1).fill("150");
  await expect(page.locator("main")).toContainText("83.33%");
  await page.goto("/unit-converter");
  await page.locator("#unit-from").selectOption("mi"); await page.locator("#unit-to").selectOption("km");
  await expect(page.locator("#unit-result")).toHaveText("1 Mile = 1.609344 Kilometres");
  await page.goto("/case-converter");
  await page.locator("#text-input-0").fill("hello from india's shop");
  await page.getByRole("button", { name: "camelCase" }).click();
  await expect(page.locator("#text-output")).toHaveValue("helloFromIndiasShop");
});
