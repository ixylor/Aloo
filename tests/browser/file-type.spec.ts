import { test, expect } from "@playwright/test";
import { getTool } from "../../packages/tool-registry/src/index";
import { download } from "./helpers";

test.skip(getTool("file-type-detector")?.status !== "available", "file type detector not built yet");

const file = (name: string, data: string | Buffer) =>
  ({ name, mimeType: "application/octet-stream", buffer: Buffer.isBuffer(data) ? data : Buffer.from(data) });
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);

function zipEntry(name: string, content = "") {
  const head = Buffer.alloc(30);
  head.write("PK\x03\x04", 0, "latin1");
  head.writeUInt16LE(20, 4);
  head.writeUInt32LE(content.length, 18);
  head.writeUInt32LE(content.length, 22);
  head.writeUInt16LE(name.length, 26);
  return Buffer.concat([head, Buffer.from(name), Buffer.from(content)]);
}

test("explains a wrong extension and downloads the same bytes under the right name", async ({ page }) => {
  await page.goto("/file-type-detector");
  await page.locator("input[type=file]").first().setInputFiles(file("holiday.jpg", png));
  await expect(page.getByText("This file is a PNG image, but its name ends in .jpg — the extension doesn't match.")).toBeVisible();
  await expect(page.getByText("image/png")).toBeVisible();
  await expect(page.getByText(/Rename it to end in \.png/)).toBeVisible();
  const saved = await download(page);
  expect(saved.name).toBe("holiday.png");
  expect(saved.data.equals(png)).toBe(true);
});

test("checks several files at once: a fitting name, a Word file inside a ZIP, and an unknown file", async ({ page }) => {
  await page.goto("/file-type-detector");
  const docx = Buffer.concat([zipEntry("[Content_Types].xml", "<Types/>"), zipEntry("word/document.xml", "<w/>")]);
  await page.locator("input[type=file]").first().setInputFiles([
    file("logo.png", png), file("report.zip", docx), file("notes.txt", "hello world, this is text"),
  ]);
  const results = page.getByRole("region", { name: "Results" });
  await expect(results.getByText("the name fits")).toBeVisible();
  await expect(results.getByText(/This file is a Word document, but its name ends in \.zip/)).toBeVisible();
  await expect(results.getByText("Alloo doesn't recognise this kind of file. It may be plain text or a rare format.")).toBeVisible();
  await expect(results.getByText("68 65 6c 6c 6f 20 77 6f 72 6c 64 2c 20 74 68 69")).toBeVisible();
  await expect(page.getByText("1 of 3 files have a name that doesn't fit.")).toBeVisible();
});

test("warns about a program with a document's name and offers no rename", async ({ page }) => {
  await page.goto("/file-type-detector");
  const exe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)]);
  await page.locator("input[type=file]").first().setInputFiles(file("invoice.pdf", exe));
  await expect(page.getByText(/Windows program, but its name ends in \.pdf/)).toBeVisible();
  await expect(page.getByText(/Be careful/)).toBeVisible();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);
});

test("reads only the start of a large file", async ({ page }) => {
  await page.goto("/file-type-detector");
  const started = await page.evaluate(() => {
    const part = new Uint8Array(1024 * 1024);
    part.set([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
    const big = new File([part, ...Array.from({ length: 63 }, () => new Uint8Array(1024 * 1024))], "big.pdf");
    const transfer = new DataTransfer();
    transfer.items.add(big);
    const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
    input.files = transfer.files;
    input.dispatchEvent(new Event("change"));
    return performance.now();
  });
  await expect(page.getByText(/PDF document/).first()).toBeVisible();
  await expect(page.getByText("64 MB")).toBeVisible();
  const took = await page.evaluate((start) => performance.now() - start, started);
  expect(took).toBeLessThan(5000);
});

test("picks up a file handed over from the homepage", async ({ page }) => {
  await page.goto("/");
  await page.locator("input[type=file]").first().setInputFiles({ name: "scan", mimeType: "", buffer: png });
  await page.getByRole("link", { name: /find file type/i }).first().click();
  await expect(page).toHaveURL(/\/file-type-detector/);
  await expect(page.getByText("This file is a PNG image, but its name has no extension.")).toBeVisible();
});
