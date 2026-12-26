import { test, expect, type Page } from "@playwright/test";
import { getTool } from "../../packages/tool-registry/src/index";

test.skip(getTool("compare-files")?.status !== "available", "compare files not built yet");

const file = (name: string, data: string | Buffer) =>
  ({ name, mimeType: "application/octet-stream", buffer: Buffer.isBuffer(data) ? data : Buffer.from(data) });
const results = (page: Page) => page.getByRole("region", { name: "Results" });

test("says where two files differ and marks the bytes", async ({ page }) => {
  await page.goto("/compare-files");
  const inputs = page.locator("input[type=file]");
  await inputs.nth(0).setInputFiles(file("a.bin", "hello world"));
  await expect(page.getByText("Now add the second file.")).toBeVisible();
  await inputs.nth(1).setInputFiles(file("b.bin", "hello wOrld"));
  await expect(results(page).getByText("The files differ: first difference at byte 7 (0x7).")).toBeVisible();
  await expect(results(page).getByText("Both files are 11 bytes.")).toBeVisible();
  await expect(results(page).locator("mark")).toHaveText(["6f", "4f"]);
  // Both files fit in one piece, so every differing byte is counted even when stopping early.
  await expect(results(page).getByText("The files differ: first difference at byte 7 (0x7). 1 byte differs.")).toBeVisible();
});

test("says which file is bigger and shows checksums when asked", async ({ page }) => {
  await page.goto("/compare-files");
  await page.getByLabel(/Also show checksums/).check();
  const inputs = page.locator("input[type=file]");
  await inputs.nth(0).setInputFiles(file("short.txt", "123456789"));
  await inputs.nth(1).setInputFiles(file("long.txt", "123456789abc"));
  await expect(results(page).getByText("The files differ: first difference at byte 9 (0x9), where the first file ends. 3 bytes differ.")).toBeVisible();
  await expect(results(page).getByText(/The second file is bigger by 3 bytes\./)).toBeVisible();
  await expect(results(page).getByText("15e2b0d3c33891ebb0f1ef609ec419420c20e320ce94c65fbc8c3312448eb225")).toBeVisible();
  await expect(results(page).locator("mark")).toHaveText(["--", "--", "--", "61", "62", "63"]);
});

test("compares files bigger than one 8 MB piece, stopping early or counting all", async ({ page }) => {
  await page.goto("/compare-files");
  const text = await page.evaluate(async () => {
    const size = 20 * 1024 * 1024;
    const make = (change: boolean) => {
      const bytes = new Uint8Array(size);
      for (let i = 0; i < size; i += 4096) bytes[i] = i & 255;
      if (change) { bytes[1000] ^= 1; bytes[19_000_000] ^= 1; }
      return new File([bytes], change ? "b.bin" : "a.bin");
    };
    const drop = (index: number, file: File) => {
      const data = new DataTransfer();
      data.items.add(file);
      document.querySelectorAll(".slots .drop")[index].dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
    };
    drop(0, make(false));
    drop(1, make(true));
    return "ok";
  });
  expect(text).toBe("ok");
  await expect(results(page).getByText("The files differ: first difference at byte 1,000 (0x3E8).", { exact: true })).toBeVisible({ timeout: 20000 });
  await expect(results(page).getByText(/Counting stopped at the first difference/)).toBeVisible();
  await page.getByLabel(/Stop at first difference/).uncheck();
  await expect(results(page).getByText("The files differ: first difference at byte 1,000 (0x3E8). 2 bytes differ.")).toBeVisible({ timeout: 20000 });
  await expect(results(page).getByText("Both files are 20,971,520 bytes.")).toBeVisible();
});

test("picks up a file handed over from the homepage as the first file", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").first().setInputFiles(file("first.bin", "same bytes"));
  await page.getByRole("link", { name: /compare two files/i }).first().click();
  await expect(page).toHaveURL(/\/compare-files/);
  await expect(page.getByText(/first\.bin/)).toBeVisible();
  await page.locator("input[type=file]").nth(1).setInputFiles(file("second.bin", "same bytes"));
  await expect(results(page).getByText("The files are identical.")).toBeVisible();
});
