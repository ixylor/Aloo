import { test, expect, type Page } from "@playwright/test";

/** A photo full of fine detail, so its file is heavy. */
async function photo(page: Page, w: number, h: number, type = "image/jpeg") {
  const b64 = await page.evaluate(async ([w, h, type]) => {
    const c = new OffscreenCanvas(w as number, h as number); const g = c.getContext("2d")!;
    const d = g.createImageData(c.width, c.height); let s = 7;
    for (let i = 0; i < d.data.length; i++) { s = (s * 1103515245 + 12345) % 2147483648; d.data[i] = i % 4 === 3 ? 255 : (s >> 16) & 255; }
    g.putImageData(d, 0, 0);
    const u = new Uint8Array(await (await c.convertToBlob({ type: type as string, quality: 0.95 })).arrayBuffer());
    let out = ""; for (let i = 0; i < u.length; i += 8192) out += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(out);
  }, [w, h, type]);
  return { name: `trip.${type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg"}`, mimeType: type, buffer: Buffer.from(b64, "base64") };
}

async function save(page: Page) {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /download/i }).first().click()]);
  const chunks: Buffer[] = []; for await (const c of (await dl.createReadStream())!) chunks.push(c as Buffer);
  const bytes = Buffer.concat(chunks);
  const info = await page.evaluate(async (b64) => {
    const u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); const b = await createImageBitmap(new Blob([u])); return [b.width, b.height];
  }, bytes.toString("base64"));
  return { name: dl.suggestedFilename(), bytes, dims: info };
}

const smaller = (page: Page) => page.getByRole("checkbox", { name: "Make the file smaller too" });
const add = async (page: Page, file: Awaited<ReturnType<typeof photo>>) => {
  await page.locator("input[type=file]").first().setInputFiles(file);
  await expect(page.getByLabel("Width")).not.toHaveValue("");
};

test("the tick box is off to begin with, and its settings show only when it is ticked", async ({ page }) => {
  await page.goto("/resize-image");
  await expect(smaller(page)).not.toBeChecked();
  await expect(page.getByLabel("Target size")).toBeHidden();
  await smaller(page).check();
  await expect(page.getByLabel("Target size")).toHaveValue("100 KB");
  await smaller(page).uncheck();
  await expect(page.getByLabel("Target size")).toBeHidden();
});

test("one press gives the asked width and height, under the asked file size", async ({ page }) => {
  await page.goto("/resize-image");
  await add(page, await photo(page, 1200, 900));
  await page.getByLabel("Width").fill("600");
  await smaller(page).check();
  await page.getByRole("button", { name: "50 KB", exact: true }).click();
  await expect(page.getByRole("button", { name: "50 KB", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("action")).toHaveText(/Resize and compress to 50 KB/);
  await page.getByTestId("action").click();
  const saved = await save(page);
  expect(saved.dims).toEqual([600, 450]);
  expect(saved.bytes.length).toBeLessThanOrEqual(50 * 1024);
  // It uses the room it has, and does not throw quality away.
  expect(saved.bytes.length).toBeGreaterThan(35 * 1024);
  expect(saved.name).toBe("trip-600x450.jpg");
});

test("a roomy target never makes the file heavier than resizing alone", async ({ page }) => {
  await page.goto("/resize-image");
  await add(page, await photo(page, 800, 600));
  await page.getByLabel("Width").fill("400");
  await page.getByTestId("action").click();
  const plain = await save(page);
  await smaller(page).check();
  await page.getByLabel("Target size").fill("5 MB");
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: /download/i }).first()).toBeVisible();
  expect((await save(page)).bytes.length).toBeLessThanOrEqual(plain.bytes.length);
});

test("a target that can't be met keeps the width and height and says so", async ({ page }) => {
  await page.goto("/resize-image");
  await add(page, await photo(page, 1200, 900));
  await smaller(page).check();
  await page.getByLabel("Target size").fill("5 KB");
  await page.getByTestId("action").click();
  await expect(page.getByText(/could not get under 5 KB at this width and height/i)).toBeVisible();
  expect((await save(page)).dims).toEqual([1200, 900]);
});

test("a PNG photo is saved as JPG, and the page says so first", async ({ page }) => {
  await page.goto("/resize-image");
  await add(page, await photo(page, 800, 600, "image/png"));
  await expect(page.getByText(/PNG photos are saved as JPG/i)).toBeHidden();
  await smaller(page).check();
  await expect(page.getByText(/PNG photos are saved as JPG/i)).toBeVisible();
  await page.getByLabel("Width").fill("400");
  await page.getByTestId("action").click();
  const saved = await save(page);
  expect(saved.name).toBe("trip-400x300.jpg");
  expect([...saved.bytes.subarray(0, 2)]).toEqual([0xff, 0xd8]);
  expect(saved.bytes.length).toBeLessThanOrEqual(100 * 1024);
});

test("a WebP photo stays WebP", async ({ page }) => {
  await page.goto("/resize-image");
  await add(page, await photo(page, 800, 600, "image/webp"));
  await page.getByLabel("Width").fill("400");
  await smaller(page).check();
  await page.getByTestId("action").click();
  const saved = await save(page);
  expect(saved.name).toBe("trip-400x300.webp");
  expect(saved.bytes.subarray(8, 12).toString()).toBe("WEBP");
  expect(saved.bytes.length).toBeLessThanOrEqual(100 * 1024);
});

test("a target size that makes no sense is asked for again", async ({ page }) => {
  await page.goto("/resize-image");
  await add(page, await photo(page, 400, 300));
  await smaller(page).check();
  await page.getByLabel("Target size").fill("small");
  await expect(page.getByText("Enter a target size, such as 50 KB.")).toBeVisible();
  await expect(page.getByTestId("action")).toBeDisabled();
  await smaller(page).uncheck();
  await expect(page.getByTestId("action")).toBeEnabled();
});
