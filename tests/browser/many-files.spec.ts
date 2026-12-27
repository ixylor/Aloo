import { test, expect } from "@playwright/test";
const file = (name: string, text: string) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });

test("rename: shows old and new names first, then one ZIP with the new names", async ({ page }) => {
  await page.goto("/rename-files");
  await page.locator("input[type=file]").first().setInputFiles([file("IMG_1.txt", "one"), file("IMG_2.txt", "two <b>x</b>")]);
  const list = page.getByRole("list", { name: "New names" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await page.getByLabel("Find", { exact: true }).fill("IMG_");
  await page.getByLabel("Replace with").fill("<i>Asha</i> ");
  await expect(list.getByRole("listitem").first()).toContainText("_i_Asha__i_ 1.txt");
  await expect(list.locator("i")).toHaveCount(0);
  await page.getByLabel("Replace with").fill("Asha ");
  const [zip] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download renamed files (ZIP)" }).click()]);
  expect(zip.suggestedFilename()).toBe("renamed-files.zip");
  const chunks: Buffer[] = []; for await (const chunk of (await zip.createReadStream())!) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("latin1");
  expect(text).toContain("Asha 1.txt"); expect(text).toContain("Asha 2.txt"); expect(text).not.toContain("IMG_");
  await expect(page.getByText(/files on your computer are not changed/i)).toBeVisible();
});

test("duplicates: finds the same contents under different names, and what could be freed", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/duplicate-files");
  const sent: string[] = []; page.on("request", (request) => { if (/^http/.test(request.url()) && request.method() !== "GET") sent.push(request.url()); });
  const big = "same ".repeat(4000);
  await page.locator("input[type=file]").first().setInputFiles([file("photo.txt", big), file("photo copy.txt", big), file("other.txt", "different"), file("photo3.txt", big.replace(/.$/, "X"))]);
  const result = page.getByRole("region", { name: "Result" });
  await expect(result).toContainText("1 group of duplicates");
  await expect(result).toContainText("photo copy.txt");
  await expect(result).not.toContainText("photo3.txt");
  await expect(result).toContainText(/20 KB/);
  await expect(page.getByText(/cannot delete files/i)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(sent).toEqual([]);
  await page.getByRole("button", { name: "Start again" }).click();
  await page.locator("input[type=file]").first().setInputFiles([file("a.txt", "1"), file("b.txt", "2")]);
  await expect(result).toContainText("No duplicates");
});
