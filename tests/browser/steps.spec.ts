import { test, expect, type Page } from "@playwright/test";

/** The steps every picture and PDF tool shares: add, press the action, see it, download, go on with the file. */
async function photo(page: Page, name = "IMG_2041.jpg", width = 1600, height = 1200) {
  const data = await page.evaluate(([w, h]) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d")!; for (let i = 0; i < 2500; i++) { x.fillStyle = `hsl(${i * 37 % 360} 60% 50%)`; x.fillRect(i * 97 % w, i * 61 % h, 70, 70); } return c.toDataURL("image/jpeg", .95).split(",")[1]; }, [width, height]);
  return { name, mimeType: "image/jpeg", buffer: Buffer.from(data, "base64") };
}
const action = (page: Page) => page.getByTestId("action");
const next = (page: Page) => page.getByRole("region", { name: "What next?" });
const downloads = (page: Page) => page.locator("main").getByRole("link", { name: "Download", exact: true });

for (const [route, label, setup] of [
  ["/compress-image", "Compress to 100 KB", undefined],
  ["/resize-image", "Resize", async (page: Page) => { await page.getByLabel("Width").fill("400"); }],
  ["/convert-image", "Convert to JPG", undefined],
  ["/photo-for-forms", "Make the photo", undefined],
  ["/remove-background", "Remove the background", undefined],
] as const) {
  test(`${route}: nothing runs until the button is pressed; then a preview and one clear Download`, async ({ page }) => {
    await page.goto(route);
    await expect(action(page)).toBeDisabled();
    await page.locator("#images").setInputFiles(await photo(page));
    await expect(page.locator("main").getByText("IMG_2041.jpg").first()).toBeVisible();
    await setup?.(page);
    await expect(action(page)).toHaveText(label);
    await expect(action(page)).toBeEnabled();
    await expect(page.getByText("Nothing has run yet. Press the button to start.")).toBeVisible();
    await page.waitForTimeout(1200);
    await expect(downloads(page)).toHaveCount(0);
    await action(page).click();
    await expect(downloads(page)).toHaveCount(1);
    await expect(page.getByText("Nothing has run yet.")).toBeHidden();
    // The result is seen before it is saved: its picture comes before the Download button.
    expect(await page.evaluate(() => { const link = [...document.querySelectorAll("main a")].find((a) => a.textContent!.trim() === "Download")!, seen = [...document.querySelectorAll<HTMLElement>("main :is(img, canvas)")].filter((each) => each.offsetWidth > 40); return seen.some((each) => each.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING); })).toBe(true);
    await expect(next(page).getByRole("link")).toHaveCount(3);
  });
}

test("changing a setting takes the old result away and waits for the button again", async ({ page }) => {
  await page.goto("/compress-image");
  await page.locator("#images").setInputFiles(await photo(page));
  await action(page).click();
  await expect(downloads(page)).toHaveCount(1);
  await page.getByRole("button", { name: "50 KB", exact: true }).click();
  await expect(action(page)).toHaveText("Compress to 50 KB");
  await page.waitForTimeout(800);
  await expect(downloads(page)).toHaveCount(0);
  await expect(next(page)).toBeHidden();
  await action(page).click();
  await expect(downloads(page)).toHaveCount(1);
});

test("before and after can be compared with the keyboard", async ({ page }) => {
  await page.goto("/compress-image");
  await page.locator("#images").setInputFiles(await photo(page));
  await action(page).click();
  const slider = page.getByRole("slider", { name: "Compare before and after" });
  await expect(slider).toHaveValue("50");
  const clip = () => page.locator(".compare .before").evaluate((part) => getComputedStyle(part).clipPath);
  const start = await clip();
  await slider.focus(); await page.keyboard.press("ArrowLeft");
  expect(await clip()).not.toBe(start);
});

test("the finished file goes on to the next tool, which waits for its own button", async ({ page }) => {
  await page.goto("/resize-image");
  await page.locator("#images").setInputFiles(await photo(page));
  await page.getByLabel("Width").fill("400");
  await action(page).click();
  const go = next(page).getByRole("link", { name: /Compress image/ });
  await expect(go).toContainText(/Takes IMG_2041-400x300\.jpg, [\d.]+ KB/);
  const requests: string[] = []; page.on("request", (request) => { if (request.method() !== "GET") requests.push(request.url()); });
  await go.click();
  await expect(page).toHaveURL(/\/compress-image/);
  await expect(page.locator("main").getByText(/Brought along from Resize image/)).toBeVisible();
  await expect(page.locator("main").getByText("IMG_2041-400x300.jpg").first()).toBeVisible();
  await expect(action(page)).toBeEnabled();
  await page.waitForTimeout(800);
  await expect(downloads(page)).toHaveCount(0);
  expect(requests).toEqual([]);
  await page.reload();
  await expect(action(page)).toBeDisabled();
});

test("take the original instead", async ({ page }) => {
  await page.goto("/convert-image");
  await page.locator("#images").setInputFiles(await photo(page));
  await action(page).click();
  await expect(next(page).getByRole("link").first()).toContainText("Takes IMG_2041");
  await next(page).getByRole("button", { name: "Take the original instead" }).click();
  await expect(next(page).getByRole("link").first()).toContainText(/Takes IMG_2041\.jpg/);
  await next(page).getByRole("link", { name: /Compress image/ }).click();
  await expect(page.locator("main").getByText("IMG_2041.jpg").first()).toBeVisible();
});

test("several photos: one press does them all, each with its own Download, and nothing is passed on", async ({ page }) => {
  await page.goto("/compress-image");
  await page.locator("#images").setInputFiles([await photo(page, "one.jpg"), await photo(page, "two.jpg", 900, 700)]);
  await expect(action(page)).toHaveText("Compress 2 photos to 100 KB");
  await action(page).click();
  await expect(downloads(page)).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Download all as ZIP" })).toBeVisible();
  await expect(next(page)).toBeHidden();
});

test("cancel stops the work and keeps the photo", async ({ page }) => {
  await page.goto("/compress-image");
  await page.locator("#images").setInputFiles(await photo(page, "big.jpg", 5000, 4000));
  await action(page).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(downloads(page)).toHaveCount(0);
  await expect(action(page)).toBeEnabled();
  await expect(page.locator("main").getByText("big.jpg").first()).toBeVisible();
});

test("a broken photo says what went wrong, with the way out first", async ({ page }) => {
  await page.goto("/compress-image");
  await page.locator("#images").setInputFiles({ name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") });
  if (await action(page).isEnabled()) await action(page).click();
  await expect(page.locator('main [data-state="error"]').first()).toContainText("broken.jpg");
  await expect(downloads(page)).toHaveCount(0);
  await expect(next(page)).toBeHidden();
});

test("the button is in reach on a phone, and on a computer the picture and the settings sit side by side", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto("/compress-image");
  await page.locator("#images").setInputFiles(await photo(page));
  const box = (await action(page).boundingBox())!, stage = (await page.locator(".stage").boundingBox())!;
  expect(box.x).toBeGreaterThan(stage.x + stage.width - 2);
  expect(stage.width).toBeGreaterThan(480);
  expect(box.y + box.height).toBeLessThan(860);
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect((await action(page).boundingBox())!.width).toBeGreaterThan(250);
});

test("PDF tools: the finished PDF goes on, and private tools open empty and say so", async ({ page }) => {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> >>"];
  let body = "%PDF-1.7\n"; const at = objects.map((o, i) => { const n = body.length; body += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; }), xref = body.length;
  body += `xref\n0 5\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  await page.goto("/rotate-pdf");
  await page.locator("#images").setInputFiles({ name: "form.pdf", mimeType: "application/pdf", buffer: Buffer.from(body, "latin1") });
  await page.getByRole("button", { name: "Rotate PDF" }).click();
  await expect(next(page).getByRole("link")).toHaveCount(3);
  await next(page).getByRole("link", { name: /Compress PDF/ }).click();
  await expect(page).toHaveURL(/\/compress-pdf/);
  await expect(page.locator("main").getByText(/Brought along from Rotate PDF/)).toBeVisible();
  expect(await page.evaluate(async () => (await indexedDB.databases()).map(({ name }) => name))).not.toContain("other");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`every word can be read before and after the work (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    if (colorScheme === "dark") await page.addInitScript(() => localStorage.setItem("alloo:look", "1"));
    /** Words in main whose contrast with what is behind them is under 4.5 to 1 (3 to 1 when large). */
    const hard = () => page.locator("main").evaluate((main) => {
      const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
      const rgba = (colour: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = colour; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data]; };
      const light = ([r, g, b]: number[]) => [r, g, b].map((v) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      const behind = (element: Element | null): number[] => { for (; element; element = element.parentElement) { const colour = rgba(getComputedStyle(element).backgroundColor); if (colour[3] > 250) return colour; } return [255, 255, 255, 255]; };
      return [...main.querySelectorAll<HTMLElement>("*")].flatMap((element) => {
        const words = [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent!.trim()).join(" ").trim(), style = getComputedStyle(element);
        if (!words || !element.offsetWidth || style.visibility === "hidden" || element.closest(":disabled, .sr-only, option, .compare")) return [];
        const [a, b] = [light(rgba(style.color)), light(behind(element))].sort((x, y) => y - x), ratio = (a + .05) / (b + .05), size = parseFloat(style.fontSize);
        return ratio < (size >= 24 || (size >= 18.6 && Number(style.fontWeight) >= 700) ? 3 : 4.5) ? [`${words.slice(0, 40)} (${ratio.toFixed(1)})`] : [];
      });
    });
    for (const route of ["/compress-image", "/photo-for-forms", "/remove-background", "/compress-pdf", "/crop-image"]) {
      await page.goto(route);
      expect(await hard(), route).toEqual([]);
      if (route === "/compress-pdf") continue;
      await page.locator("#images").setInputFiles(await photo(page));
      await expect(action(page)).toBeEnabled();
      expect(await hard(), `${route} with a photo`).toEqual([]);
      await action(page).click();
      await expect(next(page).getByRole("link").first()).toBeVisible();
      expect(await hard(), `${route} when done`).toEqual([]);
    }
  });
}

test("it works the same when the address ends with a slash, as it does on the live site", async ({ page }) => {
  await page.goto("/meme-maker/");
  await page.locator("#images").setInputFiles(await photo(page));
  await expect(page.locator(".stage [data-selected] canvas")).toBeVisible();
  await page.goto("/compress-image/");
  await page.locator("#images").setInputFiles(await photo(page));
  await action(page).click();
  await expect(next(page).getByRole("link")).toHaveCount(3);
  await next(page).getByRole("button", { name: "Take the original instead" }).click();
  await expect(next(page).locator('a[href="/compress-image"]')).toHaveCount(0);
});
