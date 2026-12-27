import { test, expect } from "@playwright/test";

test("age limit: says yes or no, shows the birth dates that fit, and asks people to compare with the notice", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/age-limit");
  await page.getByLabel("Date of birth").fill("1998-08-01");
  await page.getByLabel("Age counted on").fill("2025-08-01");
  await page.getByLabel("Lowest age").fill("18");
  await page.getByLabel("Highest age").fill("27");
  const result = page.getByRole("region", { name: "Result" });
  await expect(result).toContainText(/over the age limit/i);
  await expect(result).toContainText("27 years, 0 months, 0 days");
  await expect(result).toContainText(/2 August 1998.*1 August 2007/);
  await page.getByLabel(/Extra years/).fill("3");
  await expect(result).toContainText(/within the age limit/i);
  await expect(page.getByText(/compare.*official notice/i)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("random picker: winners without repeats, teams, and a number", async ({ page }) => {
  await page.goto("/random-picker");
  await page.getByLabel("Names or items").fill("Asha\nRavi\n\nMeena\n Asha ");
  await expect(page.getByText("4 entries")).toBeVisible();
  await page.getByLabel("How many").fill("4");
  await page.getByRole("button", { name: "Pick" }).click();
  const result = page.getByRole("region", { name: "Result" });
  await expect(result.getByRole("listitem")).toHaveCount(4);
  await page.getByRole("radio", { name: "Make teams" }).check();
  await page.getByLabel("Number of teams").fill("2");
  await page.getByRole("button", { name: "Make teams" }).click();
  await expect(result.getByRole("heading", { name: /Team/ })).toHaveCount(2);
  await page.getByRole("radio", { name: "Pick a number" }).check();
  await page.getByLabel("From", { exact: true }).fill("7"); await page.getByLabel("To", { exact: true }).fill("7");
  await page.getByRole("button", { name: "Pick" }).click();
  await expect(result).toContainText("7");
});

test("timer and stopwatch keep the right time even when the page was asleep", async ({ page }) => {
  await page.clock.install();
  await page.goto("/timer");
  await page.getByLabel("Minutes").fill("1"); await page.getByLabel("Seconds").fill("30");
  await page.getByRole("button", { name: "Start" }).click();
  await page.clock.runFor(30_000);
  await expect(page.getByRole("timer")).toHaveText("1:00");
  await page.getByRole("button", { name: "Pause" }).click();
  await page.clock.runFor(20_000);
  await expect(page.getByRole("timer")).toHaveText("1:00");
  await page.getByRole("button", { name: "Go on" }).click();
  await page.clock.fastForward(61_000);
  await expect(page.getByText("Time is up.")).toBeVisible();
  await page.getByRole("radio", { name: "Stopwatch" }).check();
  await page.getByRole("button", { name: "Start" }).click();
  await page.clock.runFor(5_000);
  await page.getByRole("button", { name: "Lap" }).click();
  await expect(page.getByRole("list", { name: "Laps" }).getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("timer")).toHaveText(/^0:0[56]\.\d\d$/);
});

test("exam countdown: several exams in order, kept only when asked", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 27, 9) });
  await page.goto("/exam-countdown");
  const add = async (name: string, date: string) => { await page.getByLabel("Exam name").fill(name); await page.getByLabel("Exam date").fill(date); await page.getByRole("button", { name: "Add exam" }).click(); };
  await add("SSC <b>CHSL</b>", "2027-02-10"); await add("Maths", "2027-01-10");
  const list = page.getByRole("list", { name: "Your exams" }).getByRole("listitem");
  await expect(list).toHaveCount(2);
  await expect(list.first()).toContainText("Maths"); await expect(list.first()).toContainText("14 days");
  await expect(list.nth(1)).toContainText("SSC <b>CHSL</b>");
  const stored = () => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
  expect(await stored()).not.toContain("Maths");
  await page.getByLabel("Keep my exams on this device").check();
  await expect.poll(stored).toContain("Maths");
  await page.reload();
  await expect(list).toHaveCount(2);
  await list.first().getByRole("button", { name: /Remove/ }).click();
  await expect(list).toHaveCount(1);
  await page.getByLabel("Keep my exams on this device").uncheck();
  expect(await stored()).not.toContain("CHSL");
});
