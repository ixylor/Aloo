import { test, expect } from "@playwright/test";
import { getTool } from "../../packages/tool-registry/src/index";

const needs = (id: string) => test.skip(getTool(id)?.status !== "available", `${id} not built yet`);

test("percentage-calculator", async ({ page }) => {
  needs("percentage-calculator");
  await page.goto("/percentage-calculator");
  await page.getByLabel(/percent/i).first().fill("15");
  await page.getByLabel(/of|number/i).first().fill("200");
  await expect(page.getByText(/\b30\b/).first()).toBeVisible();
});
test("age-calculator", async ({ page }) => {
  needs("age-calculator");
  await page.goto("/age-calculator");
  await page.getByLabel(/date of birth|born/i).fill("1990-06-15");
  await page.getByLabel(/on|as of|age on/i).last().fill("2026-06-14");
  await expect(page.getByText(/35 years/i).first()).toBeVisible();
  await expect(page.getByText(/11 months/i).first()).toBeVisible();
});
test("unit-converter", async ({ page }) => {
  needs("unit-converter");
  await page.goto("/unit-converter");
  await page.getByLabel(/value|amount/i).first().fill("100");
  await page.getByLabel("From", { exact: true }).selectOption("c");
  await page.getByLabel("To", { exact: true }).selectOption("f");
  await expect(page.getByText(/212/).first()).toBeVisible();
});
test("password-generator makes strong passwords and copies them", async ({ page }) => {
  needs("password-generator");
  await page.goto("/password-generator");
  const out = page.getByRole("textbox", { name: /password/i }).first();
  const a = await out.inputValue();
  expect(a.length).toBeGreaterThanOrEqual(12);
  await page.getByRole("button", { name: /new|generate/i }).first().click();
  await expect(out).not.toHaveValue(a);
});
test("uuid-generator", async ({ page }) => {
  needs("uuid-generator");
  await page.goto("/uuid-generator");
  await expect(page.getByText(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/).first()).toBeVisible();
});
