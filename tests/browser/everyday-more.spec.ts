import { test, expect, type Page } from "@playwright/test";
import { imageInfo } from "./helpers";

async function downloadFrom(page: Page, name: RegExp) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: file.suggestedFilename(), data: Buffer.concat(chunks) };
}

test("percentage calculator: all three questions, and honest messages", async ({ page }) => {
  await page.goto("/percentage-calculator");
  await page.getByLabel("Part").fill("45");
  await page.getByLabel("Total").fill("60");
  await expect(page.getByText("45 is 75% of 60")).toBeVisible();
  await page.getByLabel("Total").fill("0");
  await expect(page.getByText("The total can't be 0.")).toBeVisible();
  await page.getByLabel("From").fill("80");
  await page.getByLabel("To", { exact: true }).fill("100");
  await expect(page.getByText("From 80 to 100 is a 25% increase (up 20)")).toBeVisible();
  await page.getByLabel("To", { exact: true }).fill("60");
  await expect(page.getByText("From 80 to 60 is a 25% decrease (down 20)")).toBeVisible();
});

test("age calculator: totals, next birthday and days between dates", async ({ page }) => {
  await page.goto("/age-calculator");
  await expect(page.getByLabel("Age on")).not.toHaveValue("");
  await page.getByLabel("Date of birth").fill("1990-06-15");
  await page.getByLabel("Age on").fill("2026-06-14");
  await expect(page.getByText("35 years, 11 months, 30 days")).toBeVisible();
  await expect(page.getByText("13,148")).toBeVisible();
  await expect(page.getByText("1,878 and 2 days")).toBeVisible();
  await expect(page.getByText(/In 1 day, on .*(turning 36)/)).toBeVisible();
  await page.getByLabel("Age on").fill("1980-01-01");
  await expect(page.getByText(/must be on or before/)).toBeVisible();

  await page.getByLabel("Start date").fill("2026-01-01");
  await page.getByLabel("End date", { exact: true }).fill("2026-12-31");
  await expect(page.getByText("364 days (52 weeks)")).toBeVisible();
  await page.getByLabel("Include the end date").check();
  await expect(page.getByText("365 days (52 weeks and 1 day)")).toBeVisible();
});

test("unit converter: kinds of unit, swap and file sizes", async ({ page }) => {
  await page.goto("/unit-converter");
  await expect(page.getByText(/1 Metres = 3\.28/)).toBeVisible();
  await page.getByLabel("Measure").selectOption("data");
  await expect(page.getByLabel("From")).toHaveValue("mb");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("kb");
  await expect(page.getByText("1 Megabytes (MB) = 1,024 Kilobytes (KB)")).toBeVisible();
  await page.getByRole("button", { name: "Swap" }).click();
  await expect(page.getByText(/1 Kilobytes \(KB\) = 0\.0009765625 Megabytes/)).toBeVisible();
  await page.getByLabel("Value").fill("");
  await expect(page.getByText("Type a number to convert.")).toBeVisible();
  // Picking a unit of another kind switches the kind.
  await page.getByLabel("Value").fill("2");
  await page.getByLabel("From").selectOption("kg");
  await expect(page.getByLabel("Measure")).toHaveValue("mass");
  await expect(page.getByText(/2 Kilograms = 4\.40924/)).toBeVisible();
});

test("password generator: options, limits, copy, and nothing stored", async ({ page, browserName, context }) => {
  await page.goto("/password-generator");
  const out = page.getByRole("textbox", { name: "Password" });
  await expect(out).toHaveValue(/^.{20}$/);
  await expect(page.getByText(/Strength: (Strong|Fair)/)).toBeVisible();
  await page.getByRole("spinbutton", { name: "Length" }).fill("64");
  await page.getByRole("spinbutton", { name: "Length" }).blur();
  await expect(out).toHaveValue(/^.{64}$/);
  await expect(page.getByLabel("Length slider")).toHaveValue("64");
  await page.getByRole("spinbutton", { name: "Length" }).fill("500");
  await page.getByRole("spinbutton", { name: "Length" }).blur();
  await expect(out).toHaveValue(/^.{128}$/);
  await page.getByLabel(/Symbols/).uncheck();
  await page.getByLabel(/Avoid look-alike/).check();
  for (let i = 0; i < 5; i++) {
    await page.getByRole("button", { name: "New password" }).click();
    await expect(out).toHaveValue(/^[A-Za-z2-9]{128}$/);
    expect(await out.inputValue()).not.toMatch(/[Il1O0o]/);
  }
  for (const name of [/Small letters/, /Capital letters/, /Numbers/]) await page.getByLabel(name).uncheck();
  await expect(page.getByRole("alert")).toHaveText("Choose at least one kind of character.");
  await expect(out).toHaveValue("");
  await page.getByLabel(/Numbers/).check();
  await expect(out).toHaveValue(/^[2-9]{128}$/);
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copy" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await out.inputValue());
  }
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toContain(await out.inputValue());
});

test("uuid generator: many at once, styles and download", async ({ page }) => {
  await page.goto("/uuid-generator");
  const list = page.getByLabel("UUIDs");
  const first = await list.textContent();
  await page.getByRole("button", { name: "New" }).click();
  await expect(list).not.toHaveText(first!);
  await page.getByLabel("How many").fill("25");
  await page.getByLabel("How many").press("Enter");
  await expect.poll(async () => (await list.textContent())!.split("\n").length).toBe(25);
  await page.getByLabel("Capital letters").check();
  await page.getByLabel("Without hyphens").check();
  for (const line of (await list.textContent())!.split("\n")) expect(line).toMatch(/^[0-9A-F]{12}4[0-9A-F]{3}[89AB][0-9A-F]{15}$/);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /download/i }).click()]);
  expect(file.suggestedFilename()).toBe("uuids.txt");
  await page.getByLabel("How many").fill("5000");
  await page.getByLabel("How many").press("Enter");
  await expect(page.getByText(/the most is 1,000/)).toBeVisible();
  await expect.poll(async () => (await list.textContent())!.split("\n").length).toBe(1000);
});

test("QR code generator: engine loads on first input, modes, downloads, too-long text", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/qr-code-generator");
  await page.waitForLoadState("networkidle");
  expect(wasm).toEqual([]);
  const code = page.getByRole("img", { name: "QR code" });
  await expect(code).toBeHidden();

  await page.getByRole("textbox", { name: "Text or link" }).fill("https://example.com");
  await expect(code).toBeVisible();
  await expect(page.getByText("QR code ready: 25 × 25 squares.")).toBeVisible();
  expect(wasm).toHaveLength(1);
  expect(wasm[0]).toMatch(/\/wasm\/qr\.[0-9a-f]{16}\.wasm$/);

  await page.getByLabel("Error correction").selectOption("high");
  await expect(page.getByText("QR code ready: 29 × 29 squares.")).toBeVisible();

  const svg = await downloadFrom(page, /download svg/i);
  expect(svg.name).toBe("qr-code.svg");
  expect(svg.data.toString()).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 37 37"/);
  const png = await downloadFrom(page, /download png/i);
  expect(png.name).toBe("qr-code.png");
  expect(await imageInfo(page, png.data)).toEqual({ width: 1024, height: 1024 });

  await page.getByRole("textbox", { name: "Text or link" }).fill("x".repeat(3000));
  await expect(page.getByText(/too much for one QR code/)).toBeVisible();
  await expect(code).toBeHidden();

  await page.getByRole("radio", { name: "Wi-Fi" }).check();
  await expect(page.getByText("Type the network name to make a QR code.")).toBeVisible();
  await page.getByLabel("Network name").fill("Home");
  await page.getByLabel("Wi-Fi password").fill("secret;123");
  await expect(code).toBeVisible();
  await page.getByLabel("Security").selectOption("nopass");
  await expect(page.getByLabel("Wi-Fi password")).toBeHidden();

  await page.getByRole("radio", { name: "Phone" }).check();
  await page.getByLabel("Phone number").fill("+91 98765 43210");
  await expect(code).toBeVisible();
  await page.getByRole("radio", { name: "Email" }).check();
  await expect(code).toBeHidden();
  await page.getByLabel("Email address").fill("someone@example.com");
  await expect(code).toBeVisible();
  expect(wasm).toHaveLength(1);
});
