import { test, expect, type Page } from "@playwright/test";
import { download, makeImage } from "./helpers";

const results = (page: Page) => page.getByRole("region", { name: "Results" });
const pageList = (page: Page) => page.getByRole("region", { name: "Pages" }).getByRole("listitem");

/** Reads the page sizes of a PDF made by Alloo, in order, from its page objects. */
function mediaBoxes(pdf: Buffer) {
  const text = pdf.toString("latin1");
  return [...text.matchAll(/\/Type\/Page\/Parent 2 0 R\/MediaBox\[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
}

test("three pictures become a three-page A4 PDF; JPG goes in as it is; the engine loads only when needed", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/images-to-pdf");
  const wide = await makeImage(page, 800, 600, "image/jpeg");
  const tall = await makeImage(page, 300, 500, "image/png");
  const webp = await makeImage(page, 200, 200, "image/webp");
  await page.locator("#images").setInputFiles([
    { name: "wide.jpg", mimeType: "image/jpeg", buffer: wide },
    { name: "tall.png", mimeType: "image/png", buffer: tall },
    { name: "square.webp", mimeType: "image/webp", buffer: webp },
  ]);
  await expect(page.getByText("3 pictures", { exact: true })).toBeVisible();
  await expect(pageList(page)).toHaveCount(3);
  expect(wasm).toEqual([]);

  // Move the PNG to the top, from the keyboard.
  await page.getByRole("button", { name: "Move tall.png up" }).focus();
  await page.keyboard.press("Enter");
  await expect(pageList(page).first()).toContainText("tall.png");
  await expect(page.locator("#pdf-status")).toContainText("tall.png is now page 1.");
  await expect(page.getByRole("button", { name: "Move tall.png down" })).toBeFocused();

  await page.getByRole("button", { name: "Make PDF" }).click();
  const box = results(page);
  await expect(box.getByText(/images\.pdf · 3 pages ·/)).toBeVisible();
  await expect(box.getByText("2 of the pictures were not JPG, so they were saved as JPG first.")).toBeVisible();
  expect(wasm.some((url) => /\/pdf\.[0-9a-f]{16}\.wasm$/.test(url))).toBe(true);
  const { name, data } = await download(page);
  expect(name).toBe("images.pdf");
  expect(data.subarray(0, 9).toString("latin1")).toBe("%PDF-1.7\n");
  expect(data.subarray(-6).toString("latin1")).toBe("%%EOF\n");
  expect(data.toString("latin1")).toContain("/Type/Pages/Count 3/");
  expect(mediaBoxes(data)).toEqual([[595.28, 841.89], [841.89, 595.28], [595.28, 841.89]]);
  // The JPG is inside, byte for byte.
  expect(data.includes(wide)).toBe(true);
  // startxref points at the cross-reference table.
  const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(data.toString("latin1"))![1]);
  expect(data.subarray(xref, xref + 5).toString("latin1")).toBe("xref\n");
});

test("fit to image, remove and start over", async ({ page }) => {
  await page.goto("/images-to-pdf");
  const first = await makeImage(page, 800, 600, "image/jpeg");
  const second = await makeImage(page, 400, 400, "image/jpeg");
  await page.locator("#images").setInputFiles([
    { name: "first.jpg", mimeType: "image/jpeg", buffer: first },
    { name: "second.jpg", mimeType: "image/jpeg", buffer: second },
  ]);
  await page.getByRole("button", { name: "Remove second.jpg" }).click();
  await expect(pageList(page)).toHaveCount(1);
  await page.getByLabel("Page size").selectOption("fit");
  await expect(page.getByLabel("Direction")).toBeDisabled();
  await page.getByLabel("Margin").selectOption("none");
  await page.getByRole("button", { name: "Make PDF" }).click();
  await expect(results(page).getByText(/first\.pdf · 1 page ·/)).toBeVisible();
  await expect(results(page).getByText(/not JPG/)).toHaveCount(0);
  const { name, data } = await download(page);
  expect(name).toBe("first.pdf");
  expect(mediaBoxes(data)).toEqual([[600, 450]]);
  expect(data.toString("latin1")).toContain("q\n600 0 0 450 0 0 cm\n/Im0 Do\nQ");

  await page.getByRole("button", { name: "Start over" }).click();
  await expect(page.getByRole("region", { name: "Pages" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Make PDF" })).toBeDisabled();
});

test("a damaged picture gets a plain message naming it", async ({ page }) => {
  await page.goto("/images-to-pdf");
  const good = await makeImage(page, 100, 100, "image/jpeg");
  const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(200, 0x41)]);
  await page.locator("#images").setInputFiles([
    { name: "good.jpg", mimeType: "image/jpeg", buffer: good },
    { name: "broken.jpg", mimeType: "image/jpeg", buffer: broken },
  ]);
  await page.getByRole("button", { name: "Make PDF" }).click();
  const box = results(page).locator(".result[data-state=error]");
  await expect(box).toContainText("broken.jpg:");
  await expect(results(page).getByRole("link", { name: /download/i })).toHaveCount(0);
  // Without it, the PDF is made.
  await page.getByRole("button", { name: "Remove broken.jpg" }).click();
  await page.getByRole("button", { name: "Make PDF" }).click();
  await expect(results(page).getByText(/good\.pdf · 1 page ·/)).toBeVisible();
});

test("drag a row to change the order", async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== "chromium" || isMobile, "dragging rows is for mouse users; phones use Up and Down");
  await page.goto("/images-to-pdf");
  const image = await makeImage(page, 40, 40, "image/jpeg");
  await page.locator("#images").setInputFiles(["a.jpg", "b.jpg", "c.jpg"].map((name) => ({ name, mimeType: "image/jpeg", buffer: image })));
  await pageList(page).nth(2).dragTo(pageList(page).nth(0));
  await expect(pageList(page).first()).toContainText("c.jpg");
  await expect(pageList(page).nth(1)).toContainText("a.jpg");
});

test("10 phone-size photos: measure", async ({ page }, info) => {
  test.skip(!process.env.ALLOO_BENCH || info.project.name !== "chromium", "set ALLOO_BENCH=1 to measure");
  test.setTimeout(120000);
  await page.goto("/images-to-pdf");
  const photos = await page.evaluate(async () => {
    const out: string[] = [];
    for (let n = 0; n < 10; n++) {
      const canvas = new OffscreenCanvas(4032, 3024);
      const context = canvas.getContext("2d")!;
      const gradient = context.createLinearGradient(0, 0, 4032, 3024);
      gradient.addColorStop(0, `hsl(${n * 36} 60% 40%)`); gradient.addColorStop(1, `hsl(${n * 36 + 120} 50% 70%)`);
      context.fillStyle = gradient; context.fillRect(0, 0, 4032, 3024);
      const noise = context.getImageData(0, 0, 4032, 3024);
      let seed = n + 1;
      for (let i = 0; i < noise.data.length; i += 4) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const d = (seed >> 16) % 24 - 12;
        noise.data[i] += d; noise.data[i + 1] += d; noise.data[i + 2] += d;
      }
      context.putImageData(noise, 0, 0);
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let text = ""; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      out.push(btoa(text));
    }
    return out;
  });
  const files = photos.map((data, n) => ({ name: `IMG_${n}.jpg`, mimeType: "image/jpeg", buffer: Buffer.from(data, "base64") }));
  const total = files.reduce((sum, file) => sum + file.buffer.length, 0);
  await page.locator("#images").setInputFiles(files);
  await page.getByRole("button", { name: "Make PDF" }).click();
  const line = results(page).getByText(/images\.pdf · 10 pages ·/);
  await expect(line).toBeVisible({ timeout: 60000 });
  console.log(`10 photos 4032×3024, ${(total / 1024 / 1024).toFixed(2)} MB in → ${await line.textContent()}`);
});
