import { test, expect, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { origin } from "../../playwright.config";

const file = (name: string, data: string | Buffer, mimeType = "application/octet-stream") =>
  ({ name, mimeType, buffer: Buffer.isBuffer(data) ? data : Buffer.from(data) });

async function saveFirst(page: Page) {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /download/i }).first().click()]);
  return { name: dl.suggestedFilename(), path: (await dl.path())! };
}

async function lock(page: Page, input: Parameters<Page["setInputFiles"]>[1], password: string) {
  await page.goto("/encrypt-file");
  await page.locator("input[type=file]").first().setInputFiles(input);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Encrypt" }).click();
  return saveFirst(page);
}

async function unlockPage(page: Page, path: string, password: string) {
  await page.goto("/decrypt-file");
  await page.locator("input[type=file]").first().setInputFiles(path);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Decrypt" }).click();
}

test("a 5 MB file round-trips with its name, and nothing is sent anywhere", async ({ page }) => {
  test.setTimeout(60000);
  const sent: string[] = [];
  page.on("request", (r) => { if (!r.url().startsWith("blob:") && (r.method() !== "GET" || !r.url().startsWith(origin))) sent.push(`${r.method()} ${r.url()}`); });
  const data = randomBytes(5 * 1024 * 1024);
  const locked = await lock(page, file("big photo.jpg", data, "image/jpeg"), "five megabytes of secrets");
  expect(locked.name).toBe("big photo.jpg.alloo");
  const sealed = readFileSync(locked.path);
  expect(sealed.subarray(0, 6).toString()).toBe("ALLOO2");
  expect(sealed.length).toBe(47 + 2 + "big photo.jpg".length + data.length + 6 * 16);
  expect(sealed.includes(Buffer.from("big photo"))).toBe(false);
  await unlockPage(page, locked.path, "five megabytes of secrets");
  const opened = await saveFirst(page);
  expect(opened.name).toBe("big photo.jpg");
  expect(readFileSync(opened.path).equals(data)).toBe(true);
  expect(sent).toEqual([]);
});

test("no password is left in localStorage, sessionStorage or IndexedDB", async ({ page }) => {
  const password = "Unique-Pa55word-7781";
  const locked = await lock(page, file("note.txt", "hello"), password);
  await unlockPage(page, locked.path, password);
  await expect(page.getByRole("link", { name: /download note\.txt/i })).toBeVisible();
  const stored = await page.evaluate(async () => {
    const out: string[] = [];
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) out.push(store.key(i)!, store.getItem(store.key(i)!) ?? "");
    }
    for (const info of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(info.name!);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const name of Array.from(db.objectStoreNames)) {
        const values = await new Promise<unknown[]>((resolve) => {
          const request = db.transaction(name).objectStore(name).getAll();
          request.onsuccess = () => resolve(request.result);
        });
        out.push(name, JSON.stringify(values));
      }
      db.close();
    }
    return out.join("\n");
  });
  expect(stored).not.toContain(password);
  expect(stored).not.toContain("Unique-Pa55");
});

test("wrong password, a file that isn't locked, and a damaged file get plain messages", async ({ page }) => {
  const locked = await lock(page, file("a.txt", "x".repeat(3000)), "right password here");
  await unlockPage(page, locked.path, "wrong password");
  await expect(page.getByText("That password doesn't open this file.")).toBeVisible();

  const dir = mkdtempSync(join(tmpdir(), "alloo-lock-"));
  try {
    const plain = join(dir, "plain.txt");
    writeFileSync(plain, "just text");
    await unlockPage(page, plain, "anything");
    await expect(page.getByText("This is not a file locked with Alloo.")).toBeVisible();

    const damaged = join(dir, "damaged.alloo");
    const bytes = readFileSync(locked.path);
    writeFileSync(damaged, bytes.subarray(0, bytes.length - 10));
    await unlockPage(page, damaged, "right password here");
    await expect(page.getByText(/damaged or incomplete/)).toBeVisible();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lock page: passwords must match, weak ones are flagged but allowed, show password works", async ({ page }) => {
  await page.goto("/encrypt-file");
  await expect(page.getByText("If you forget this password, nobody can open the file — not even Alloo.")).toBeVisible();
  await page.locator("input[type=file]").first().setInputFiles([file("one.txt", "1"), file("two.txt", "2")]);
  await page.getByLabel("Password", { exact: true }).fill("abc");
  await expect(page.getByText(/weak password/i)).toBeVisible();
  await page.getByLabel("Confirm password").fill("abd");
  await page.getByRole("button", { name: "Encrypt" }).click();
  await expect(page.getByText(/don't match/).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /download/i })).toHaveCount(0);
  await page.getByLabel("Show password").check();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
  await page.getByLabel("Confirm password").fill("abc");
  await page.getByRole("button", { name: "Encrypt" }).click();
  await expect(page.getByRole("link", { name: "Download one.txt.alloo" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Download two.txt.alloo" })).toBeVisible();
});

test("an old ALLOO1 file still opens", async ({ page }) => {
  await page.goto("/decrypt-file");
  const b64 = await page.evaluate(async () => {
    // The ALLOO1 layout: magic, u32 rounds, 16-byte salt, 12-byte IV, AES-GCM output.
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode("old pw"), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 310000 }, base,
      { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode("old secret")));
    const out = new Uint8Array(38 + sealed.length);
    out.set(new TextEncoder().encode("ALLOO1"));
    new DataView(out.buffer).setUint32(6, 310000);
    out.set(salt, 10); out.set(iv, 26); out.set(sealed, 38);
    let s = ""; for (const x of out) s += String.fromCharCode(x); return btoa(s);
  });
  await page.locator("input[type=file]").first().setInputFiles(file("letter.txt.alloo", Buffer.from(b64, "base64")));
  await page.getByLabel("Password", { exact: true }).fill("old pw");
  await page.getByRole("button", { name: "Decrypt" }).click();
  const opened = await saveFirst(page);
  expect(opened.name).toBe("letter.txt");
  expect(readFileSync(opened.path, "utf8")).toBe("old secret");
});

test("a 100 MB file: measure lock speed", async ({ page }, info) => {
  test.skip(!process.env.ALLOO_BENCH || info.project.name !== "chromium", "set ALLOO_BENCH=1 to measure");
  test.setTimeout(180000);
  const dir = mkdtempSync(join(tmpdir(), "alloo-bench-"));
  try {
    const path = join(dir, "hundred.bin");
    writeFileSync(path, randomBytes(100 * 1024 * 1024));
    await page.goto("/encrypt-file");
    await page.locator("input[type=file]").first().setInputFiles(path);
    await page.getByLabel("Password", { exact: true }).fill("benchmark password");
    await page.getByLabel("Confirm password").fill("benchmark password");
    await page.getByRole("button", { name: "Encrypt" }).click();
    const line = page.getByText(/locked in/);
    await expect(line).toBeVisible({ timeout: 170000 });
    console.log(`100 MB lock: ${await line.textContent()}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
