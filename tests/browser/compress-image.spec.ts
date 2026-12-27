import { expect, test } from "@playwright/test";

test("image handoff runs once, and batch ZIP loads when requested", async ({ page }) => {
  const scripts: string[] = [];
  page.context().on("request", (request) => {
    if (request.url().endsWith(".js")) scripts.push(request.url());
  });
  await page.goto("/");
  const bytes = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(48, 32);
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#ffb020";
    context.fillRect(0, 0, 48, 32);
    return Array.from(new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()));
  });
  const file = { name: "sample.png", mimeType: "image/png", buffer: Buffer.from(bytes) };

  await page.locator("#home-file").setInputFiles(file);
  await page.getByRole("list", { name: "Matching tools" }).getByRole("link", { name: "Compress image" }).click();
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: "Download", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: "Download", exact: true })).toHaveCount(0);

  await page.getByLabel("Choose images").setInputFiles([file, { ...file, name: "second.png" }]);
  await page.getByTestId("action").click();
  await expect(page.getByRole("link", { name: "Download", exact: true })).toHaveCount(2);
  await page.getByRole("button", { name: "20 KB", exact: true }).click();
  await page.getByTestId("action").click();
  await expect(page.getByText(/under 20 KB/)).toHaveCount(2);
  const beforeZip = scripts.length;
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download all as ZIP" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("alloo-images.zip");
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(chunk as Buffer);
  const zip = Buffer.concat(chunks);
  expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  expect(zip.includes("sample.jpg")).toBe(true);
  expect(zip.includes("second.jpg")).toBe(true);
  expect(scripts.length).toBeGreaterThan(beforeZip);
});
test("refuses a giant image from its header, without decoding it", async ({ page }) => {
  await page.goto("/compress-image");
  // PNG header claiming 30000 x 30000 pixels (900 megapixels); body is tiny.
  const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...be32(30000), ...be32(30000), 8, 6, 0, 0, 0, ...new Array(64).fill(0)]);
  await page.locator("input[type=file]").first().setInputFiles({ name: "huge.png", mimeType: "image/png", buffer: png });
  await page.getByTestId("action").click();
  await expect(page.getByText(/too large|megapixels|too many pixels/i).first()).toBeVisible({ timeout: 5000 });
});
