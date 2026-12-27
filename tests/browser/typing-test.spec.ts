import { test, expect, type Page } from "@playwright/test";

const passage = (page: Page) => page.locator("[data-passage]");
const box = (page: Page) => page.getByLabel("Type here");
const result = (page: Page) => page.getByRole("region", { name: "Result" });

test("English: the clock starts with the first key, mistakes are shown, and the formula is stated", async ({ page }) => {
  await page.goto("/typing-test");
  await expect(page.getByText("The time starts when you press the first key.")).toBeVisible();
  const words = (await passage(page).innerText()).split(/\s+/);
  await box(page).focus();
  await page.waitForTimeout(1200);
  await expect(page.getByRole("timer")).toHaveText("5:00");
  await page.keyboard.type(`${words[0]} ${words[1]} wrongword ${words[3]} `);
  await expect(page.getByRole("timer")).not.toHaveText("5:00");
  await page.getByRole("button", { name: "Finish now" }).click();
  await expect(result(page)).toContainText("Mistakes");
  await expect(result(page).getByTestId("mistakes")).toHaveText("1");
  await expect(result(page).getByTestId("correct")).toHaveText("3");
  await expect(result(page)).toContainText(/words a minute/i);
  await expect(result(page)).toContainText(words[2]);
  await expect(page.getByText(/5 characters.*one word/i)).toBeVisible();
  await expect(page.getByText(/practice.*not an official result/i)).toBeVisible();
  await expect(box(page)).toHaveAttribute("readonly", "");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(box(page)).toHaveValue("");
  await expect(page.getByRole("timer")).toHaveText("5:00");
});

test("the test ends by itself when the time is up", async ({ page }) => {
  await page.clock.install();
  await page.goto("/typing-test");
  await page.getByRole("combobox", { name: "Time" }).selectOption("1");
  await box(page).focus();
  await page.keyboard.type("a");
  await page.clock.runFor(61_000);
  await expect(result(page)).toBeVisible();
  await expect(page.getByRole("timer")).toHaveText("0:00");
  await expect(box(page)).toHaveAttribute("readonly", "");
});

test("Hindi Inscript works on an English keyboard, with a picture of the keys", async ({ page }, info) => {
  test.skip(info.project.name !== "chromium", "needs a real keyboard");
  await page.goto("/typing-test");
  await page.getByLabel("Language").selectOption("hi");
  await expect(page.getByLabel("Keyboard")).toHaveValue("inscript");
  await expect(passage(page)).toHaveAttribute("lang", "hi");
  await expect(box(page)).toBeEnabled();
  await box(page).focus();
  for (const key of ["k", "e", "j", "d", "/"]) await page.keyboard.press(key);
  await page.keyboard.press("Space");
  await page.keyboard.press("Shift+Digit7");
  await expect(box(page)).toHaveValue("कार्य क्ष");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await expect(box(page)).toHaveValue("");
  await page.getByText("Show the keys").click();
  await expect(page.getByRole("table", { name: "Hindi Inscript keys" })).toContainText("ख");

  // Someone with their own Hindi keyboard set up types straight through.
  await page.getByRole("button", { name: /Try again|Start again/ }).click();
  await page.getByLabel("Keyboard").selectOption("own");
  await box(page).focus();
  await page.keyboard.type("k");
  await expect(box(page)).toHaveValue("k");
});

test("your own text, no pasting into the answer, and nothing is kept or sent", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/typing-test");
  const sent: string[] = [];
  page.on("request", (request) => { if (/^http/.test(request.url()) && !request.url().includes("/_astro/")) sent.push(request.url()); });
  await page.getByRole("combobox", { name: "Passage" }).selectOption("own");
  await page.getByLabel("Your text").fill("My private <b>letter</b>\n\nto the office");
  await expect(passage(page)).toHaveText("My private <b>letter</b> to the office");
  await box(page).focus();
  await box(page).evaluate((element) => { const data = new DataTransfer(); data.setData("text/plain", "My private"); element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); });
  await expect(box(page)).toHaveValue("");
  await expect(page.getByText("Pasting is off here. Type the words yourself.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(sent).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain("private");
});
