import { test, expect, type Page } from "@playwright/test";

const file = (name: string, data: Buffer | string) => ({ name, mimeType: "application/octet-stream", buffer: Buffer.isBuffer(data) ? data : Buffer.from(data) });
const view = (page: Page) => page.getByRole("region", { name: "Bytes of the file" });
const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489", "hex");

test("shows the file type and size, marks the row it jumps to, and explains bad offsets", async ({ page }) => {
  await page.goto("/hex-viewer");
  const data = Buffer.concat([png, Buffer.alloc(4000, 0x2e)]);
  await page.locator("input[type=file]").first().setInputFiles(file("picture.png", data));
  await expect(page.getByText(/picture\.png · 3\.94 KB \(4,033 bytes\) · File type: PNG image/)).toBeVisible();
  await expect(view(page).getByText("89 50 4e 47 0d 0a 1a 0a  00 00 00 0d 49 48 44 52", { exact: true })).toBeVisible();
  await expect(view(page).getByText(".PNG........IHDR", { exact: true })).toBeVisible();
  const go = page.getByLabel("Go to offset");
  await go.fill("0xA0");
  await go.press("Enter");
  const marked = page.locator("#hex-rows [data-mark]");
  await expect(marked).toHaveCount(1);
  await expect(marked.locator("span").first()).toHaveText("000000a0");
  await go.fill("zz");
  await go.press("Enter");
  await expect(page.getByText("Type the offset in hex, for example 1A2B or 0x1A2B.")).toBeVisible();
  await go.fill("fc1");
  await go.press("Enter");
  await expect(page.getByText("That is past the end of the file. The last byte is at 0xFC0.")).toBeVisible();
});

test("says so when a file is empty or not recognised", async ({ page }) => {
  await page.goto("/hex-viewer");
  await page.locator("input[type=file]").first().setInputFiles(file("empty.bin", ""));
  await expect(page.getByText("empty.bin is empty: it has no bytes to show.")).toBeVisible();
  await page.locator("input[type=file]").first().setInputFiles(file("odd.bin", Buffer.from([1, 2, 3, 0, 9, 200])));
  await expect(page.getByText(/odd\.bin · 6 B \(6 bytes\) · File type: not recognised/)).toBeVisible();
  await expect(view(page).getByText("01 02 03 00 09 c8", { exact: true })).toBeVisible();
});

test("draws only visible rows and moves with Page Down, End and Home", async ({ page }) => {
  await page.goto("/hex-viewer");
  const big = Buffer.alloc(4 * 1024 * 1024, 0x41);
  await page.locator("input[type=file]").first().setInputFiles(file("big.bin", big));
  const rows = page.locator("#hex-rows > div");
  await expect(rows.first().locator("span").first()).toHaveText("00000000");
  expect(await rows.count()).toBeLessThan(40);
  await view(page).focus();
  await page.keyboard.press("PageDown");
  await expect(view(page).getByText("00000130", { exact: true })).toBeVisible();
  await page.keyboard.press("End");
  await expect(view(page).getByText("003ffff0", { exact: true })).toBeVisible();
  expect(await rows.count()).toBeLessThan(40);
  await page.keyboard.press("Home");
  await expect(view(page).getByText("00000000", { exact: true })).toBeVisible();
});

test("opens a 64 MB file reading only small pieces, and reaches its last bytes", async ({ page }) => {
  await page.goto("/hex-viewer");
  await page.evaluate(() => {
    const sizes: number[] = [];
    (window as unknown as { sizes: number[] }).sizes = sizes;
    const slice = Blob.prototype.slice;
    Blob.prototype.slice = function (this: Blob, start?: number, end?: number, type?: string) {
      const part = slice.call(this, start, end, type);
      sizes.push(part.size);
      return part;
    };
    const mb = new Uint8Array(1024 * 1024).fill(0x42);
    const last = new Uint8Array(1024 * 1024).fill(0x42);
    last.set(new TextEncoder().encode("THE END!"), last.length - 8);
    const big = new File([...Array.from({ length: 63 }, () => mb), last], "huge.bin");
    const data = new DataTransfer();
    data.items.add(big);
    document.querySelector("#drop-image")!.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByText(/huge\.bin · 64 MB/)).toBeVisible();
  await view(page).focus();
  await page.keyboard.press("End");
  await expect(view(page).getByText("03fffff0", { exact: true })).toBeVisible();
  await expect(view(page).getByText("BBBBBBBBTHE END!", { exact: true })).toBeVisible();
  await page.getByLabel("Go to offset").fill("2000000");
  await page.getByLabel("Go to offset").press("Enter");
  await expect(page.locator("#hex-rows [data-mark] span").first()).toHaveText("02000000");
  await page.mouse.wheel(0, 0);
  const sizes = await page.evaluate(() => (window as unknown as { sizes: number[] }).sizes);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(64 * 1024);
  expect(sizes.reduce((a, b) => a + b, 0)).toBeLessThan(1024 * 1024);
});

test("picks up a file handed over from the homepage", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").first().setInputFiles(file("note.txt", "Hello from the homepage"));
  await page.getByRole("link", { name: /look inside a file/i }).first().click();
  await expect(page).toHaveURL(/\/hex-viewer/);
  await expect(view(page).getByText("Hello from the h", { exact: true })).toBeVisible();
});
