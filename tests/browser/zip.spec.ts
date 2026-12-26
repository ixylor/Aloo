import { test, expect, type Download, type Page } from "@playwright/test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

const file = (name: string, data: Buffer | string, mimeType = "application/octet-stream") =>
  ({ name, mimeType, buffer: Buffer.isBuffer(data) ? data : Buffer.from(data) });
const results = (page: Page) => page.getByRole("region", { name: "Results" });

async function bytesOf(download: Download) {
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** A ZIP built by hand (stored or deflated entries), for archives no normal tool would make. */
function handMade(entries: { name: string; data: Buffer; deflate?: boolean; flags?: number; size?: number }[]) {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const body = entry.deflate ? deflateRawSync(entry.data) : entry.data;
    const method = entry.deflate ? 8 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(entry.flags ?? 0, 6);
    local.writeUInt16LE(method, 8); local.writeUInt32LE(crc32(entry.data), 14);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(entry.data.length, 22); local.writeUInt16LE(name.length, 26);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(20, 6);
    header.writeUInt16LE(entry.flags ?? 0, 8); header.writeUInt16LE(method, 10); header.writeUInt32LE(crc32(entry.data), 16);
    header.writeUInt32LE(body.length, 20); header.writeUInt32LE(entry.size ?? entry.data.length, 24);
    header.writeUInt16LE(name.length, 28); header.writeUInt32LE(offset, 42);
    parts.push(local, name, body);
    central.push(header, name);
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

test("zip 3 files, then extract them byte-identical; the engine loads only when needed", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  const inputs = [
    file("notes.txt", "Hello from Alloo. ".repeat(2000), "text/plain"),
    file("data.bin", Buffer.from(Array.from({ length: 70_000 }, (_, i) => (i * 7919) % 251))),
    file("photo.jpg", Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 31) & 255)), "image/jpeg"),
  ];
  await page.goto("/zip-files");
  await page.locator("#images").setInputFiles(inputs);
  await expect(page.getByText("3 files", { exact: false }).first()).toBeVisible();
  expect(wasm).toEqual([]);
  await page.getByRole("button", { name: "Make ZIP" }).click();
  const box = results(page);
  await expect(box.getByText(/files\.zip · 3 files ·/)).toBeVisible();
  await expect(box.getByText(/% smaller/)).toBeVisible();
  await expect(box.getByText(/1 file was stored/)).toBeVisible();
  expect(wasm.some((url) => /\/wasm\/archive\.[0-9a-f]+\.wasm$/.test(url))).toBe(true);
  const [download] = await Promise.all([page.waitForEvent("download"), box.getByRole("link", { name: "Download files.zip" }).click()]);
  expect(download.suggestedFilename()).toBe("files.zip");
  const zip = await bytesOf(download);
  expect(zip.readUInt32LE(0)).toBe(0x04034b50);

  wasm.length = 0;
  await page.goto("/extract-zip");
  expect(wasm).toEqual([]);
  await page.locator("#images").setInputFiles(file("files.zip", zip, "application/zip"));
  const listing = results(page);
  await expect(listing.getByText(/3 files · .* when extracted/)).toBeVisible();
  for (const { name } of inputs) await expect(listing.getByText(name, { exact: true })).toBeVisible();
  const saved = new Map<string, Buffer>();
  const pending: Promise<void>[] = [];
  page.on("download", (dl) => { pending.push(bytesOf(dl).then((data) => { saved.set(dl.suggestedFilename(), data); })); });
  await listing.getByRole("button", { name: "Download all" }).click();
  await expect.poll(() => pending.length, { timeout: 15000 }).toBe(3);
  await Promise.all(pending);
  for (const { name, buffer } of inputs) expect(saved.get(name)?.equals(buffer), name).toBe(true);
  await expect(listing.getByText(/3 files saved/)).toBeVisible();
});

test("lists folders as an indented tree and saves one chosen file", async ({ page }) => {
  const zip = handMade([
    { name: "project/readme.txt", data: Buffer.from("read me") },
    { name: "project/src/main.c", data: Buffer.from("int main(void) { return 0; }\n".repeat(50)), deflate: true },
    { name: "top.txt", data: Buffer.from("top") },
  ]);
  await page.goto("/extract-zip");
  await page.locator("#images").setInputFiles(file("project.zip", zip, "application/zip"));
  const listing = results(page);
  await expect(listing.getByText(/3 files in 2 folders/)).toBeVisible();
  await expect(listing.getByText("project/", { exact: true })).toBeVisible();
  await expect(listing.getByText("src/", { exact: true })).toBeVisible();
  await expect(listing.getByText("main.c", { exact: true })).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), listing.getByRole("button", { name: "Download project/src/main.c" }).click()]);
  expect(download.suggestedFilename()).toBe("main.c");
  expect((await bytesOf(download)).toString()).toBe("int main(void) { return 0; }\n".repeat(50));
  await listing.getByLabel("Select top.txt").check();
  await expect(listing.getByRole("button", { name: "Download selected (1)" })).toBeEnabled();
});

test("a zip-slip archive is made safe: no file is saved outside its folder", async ({ page }) => {
  const zip = handMade([
    { name: "../../../../Windows/evil.txt", data: Buffer.from("evil") },
    { name: "C:\\Users\\Public\\x.txt", data: Buffer.from("x") },
  ]);
  await page.goto("/extract-zip");
  await page.locator("#images").setInputFiles(file("slip.zip", zip, "application/zip"));
  const listing = results(page);
  await expect(listing.getByText("Windows/", { exact: true })).toBeVisible();
  await expect(listing.getByText("evil.txt")).toBeVisible();
  await expect(listing.getByText("(name made safe)")).toHaveCount(2);
  await expect(listing.getByText(/\.\./)).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent("download"), listing.getByRole("button", { name: "Download Windows/evil.txt" }).click()]);
  expect(download.suggestedFilename()).toBe("evil.txt");
  expect((await bytesOf(download)).toString()).toBe("evil");
});

test("a zip bomb stops with a plain message", async ({ page }) => {
  const zip = handMade([{ name: "huge.bin", data: Buffer.alloc(64 * 1024 * 1024), deflate: true }]);
  expect(zip.length).toBeLessThan(200_000);
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.goto("/extract-zip");
  await page.locator("#images").setInputFiles(file("bomb.zip", zip, "application/zip"));
  const listing = results(page);
  await expect(listing.getByText(/64 MB when extracted/)).toBeVisible();
  await listing.getByRole("button", { name: "Download huge.bin" }).click();
  await expect(listing.getByText(/zip bomb/)).toBeVisible({ timeout: 15000 });
  expect(downloads).toBe(0);
});

test("Download all stops early when many small files together make a zip bomb", async ({ page }) => {
  // 12 files of 8 MB of zeros: each passes the per-file check, but together they are about
  // 1000 times the archive's size. The task stops once past 64 MB in total.
  const zeros = Buffer.alloc(8 * 1024 * 1024);
  const zip = handMade(Array.from({ length: 12 }, (_, i) => ({ name: `part${i}.bin`, data: zeros, deflate: true })));
  expect(zip.length).toBeLessThan(200_000);
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.goto("/extract-zip");
  await page.locator("#images").setInputFiles(file("parts.zip", zip, "application/zip"));
  const listing = results(page);
  await expect(listing.getByText(/12 files · 96 MB when extracted/)).toBeVisible();
  await listing.getByRole("button", { name: "Download all" }).click();
  await expect(listing.getByText(/would unpack to an unsafe size/)).toBeVisible({ timeout: 20000 });
  await expect(listing.getByText(/8 files were saved before Alloo stopped/)).toBeVisible();
  expect(downloads).toBeLessThanOrEqual(8);
});

test("password-protected, lying and non-ZIP files get plain messages", async ({ page }) => {
  await page.goto("/extract-zip");
  const picker = page.locator("#images");
  await picker.setInputFiles(file("locked.zip", handMade([{ name: "secret.txt", data: Buffer.from("x"), flags: 1 }]), "application/zip"));
  await expect(page.getByText("This ZIP is password-protected; Alloo can't open those yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Download all" })).toBeDisabled();

  await picker.setInputFiles(file("liar.zip", handMade([{ name: "a.txt", data: Buffer.from("x".repeat(5000)), deflate: true, size: 100 }]), "application/zip"));
  await page.getByRole("button", { name: "Download a.txt" }).click();
  await expect(results(page).getByText(/damaged or incomplete/)).toBeVisible();

  await picker.setInputFiles(file("notes.zip", "this is not really a zip", "application/zip"));
  await expect(page.getByText(/isn't a ZIP archive/)).toBeVisible();
});

test("zips a chosen folder, keeping its folders", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "alloo-zip-"));
  try {
    mkdirSync(join(dir, "Trip", "day1"), { recursive: true });
    writeFileSync(join(dir, "Trip", "plan.txt"), "plan");
    writeFileSync(join(dir, "Trip", "day1", "notes.txt"), "day one");
    await page.goto("/zip-files");
    await page.locator("#folder").setInputFiles(join(dir, "Trip"));
    await expect(page.getByText("Trip/day1/notes.txt", { exact: false })).toBeVisible();
    await page.getByLabel("Faster").check();
    await page.getByRole("button", { name: "Make ZIP" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), results(page).getByRole("link", { name: "Download Trip.zip" }).click()]);
    const zip = await bytesOf(download);
    expect(zip.includes("Trip/day1/notes.txt")).toBe(true);
    expect(zip.includes("Trip/plan.txt")).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("100 MB: measure zip and unzip speed", async ({ page }, info) => {
  test.skip(!process.env.ALLOO_BENCH || info.project.name !== "chromium", "set ALLOO_BENCH=1 to measure");
  test.setTimeout(300000);
  const dir = mkdtempSync(join(tmpdir(), "alloo-bench-"));
  try {
    // Spreadsheet-like rows with random numbers: compresses to roughly half, like real CSV exports.
    const words = ["alloo", "zip", "file", "folder", "report", "2026", "total", "value", "name", "row"];
    let seed = 1;
    const lines: string[] = [];
    let size = 0;
    while (size < 100 * 1024 * 1024) {
      seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0;
      const line = `${words[seed % 10]},${(seed >>> 8) % 100000},${words[(seed >>> 4) % 10]},${seed.toString(36)}\n`;
      lines.push(line);
      size += line.length;
    }
    const path = join(dir, "hundred.csv");
    writeFileSync(path, lines.join(""));
    for (const mode of ["Faster", "Smaller (slower)"]) {
      await page.goto("/zip-files");
      await page.locator("#images").setInputFiles(path);
      await page.getByLabel(mode).check();
      await page.getByRole("button", { name: "Make ZIP" }).click();
      const line = results(page).getByText(/made in/);
      await expect(line).toBeVisible({ timeout: 280000 });
      console.log(`100 MB zip (${mode}): ${await line.textContent()}`);
    }
    const [download] = await Promise.all([page.waitForEvent("download"), results(page).getByRole("link", { name: /Download/ }).click()]);
    const zipPath = join(dir, "hundred.zip");
    await download.saveAs(zipPath);
    await page.goto("/extract-zip");
    await page.locator("#images").setInputFiles(zipPath);
    await results(page).getByRole("button", { name: "Download hundred.csv" }).click();
    const done = results(page).getByText(/took/);
    await expect(done).toBeVisible({ timeout: 280000 });
    console.log(`100 MB unzip: ${await done.textContent()}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
