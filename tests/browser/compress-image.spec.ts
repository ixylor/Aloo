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
  await expect(page.getByRole("link", { name: "Download", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: "Download", exact: true })).toHaveCount(0);

  await page.getByLabel("Choose images").setInputFiles([file, { ...file, name: "second.png" }]);
  await expect(page.getByRole("link", { name: "Download", exact: true })).toHaveCount(2);
  await page.getByRole("button", { name: "20 KB", exact: true }).click();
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