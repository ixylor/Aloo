import { test, expect } from "@playwright/test";
import { getTool } from "../../packages/tool-registry/src/index";

const needs = (id: string) => test.skip(getTool(id)?.status !== "available", `${id} not built yet`);
const input = (page: any) => page.getByRole("textbox").first();
const output = (page: any) => page.getByRole("textbox", { name: /result|output/i }).first();

test("case-converter", async ({ page }) => {
  needs("case-converter");
  await page.goto("/case-converter");
  await input(page).fill("hello big world");
  await page.getByRole("button", { name: /title case/i }).click();
  await expect(output(page)).toHaveValue("Hello Big World");
});
test("json-formatter shows the error line", async ({ page }) => {
  needs("json-formatter");
  await page.goto("/json-formatter");
  await input(page).fill('{\n  "a": 1,\n  "b": \n}');
  await expect(page.getByText(/line 4/i).first()).toBeVisible();
  await input(page).fill('{"a":1}');
  await page.getByRole("button", { name: /format|beautify/i }).first().click();
  await expect(output(page)).toHaveValue('{\n  "a": 1\n}');
});
test("csv-to-json", async ({ page }) => {
  needs("csv-to-json");
  await page.goto("/csv-to-json");
  await input(page).fill("name,age\nAsha,31");
  await expect(output(page)).toHaveValue(/"name": "Asha"/);
});
test("json-to-csv", async ({ page }) => {
  needs("json-to-csv");
  await page.goto("/json-to-csv");
  await input(page).fill('[{"a":1,"b":"x, y"}]');
  await expect(output(page)).toHaveValue('a,b\n1,"x, y"');
});
test("base64 round trip with unicode", async ({ page }) => {
  needs("base64");
  await page.goto("/base64");
  await input(page).fill("नमस्ते");
  await page.getByRole("button", { name: /encode/i }).click();
  await expect(output(page)).toHaveValue("4KSo4KSu4KS44KWN4KSk4KWH");
});
test("url-encode", async ({ page }) => {
  needs("url-encode");
  await page.goto("/url-encode");
  await input(page).fill("a b&c");
  await page.getByRole("button", { name: /encode/i }).click();
  await expect(output(page)).toHaveValue("a%20b%26c");
});
test("remove-duplicate-lines", async ({ page }) => {
  needs("remove-duplicate-lines");
  await page.goto("/remove-duplicate-lines");
  await input(page).fill("a\nb\na\nc");
  await expect(output(page)).toHaveValue("a\nb\nc");
  await expect(page.getByText(/1 duplicate/i).first()).toBeVisible();
});
test("sort-text", async ({ page }) => {
  needs("sort-text");
  await page.goto("/sort-text");
  await input(page).fill("item10\nitem2\nitem1");
  await expect(output(page)).toHaveValue("item1\nitem2\nitem10");
});
test("text-compare highlights changes", async ({ page }) => {
  needs("text-compare");
  await page.goto("/text-compare");
  await page.getByRole("textbox").nth(0).fill("a\nb\nc");
  await page.getByRole("textbox").nth(1).fill("a\nx\nc");
  await expect(page.locator("del, [data-change=removed]").filter({ hasText: "b" }).first()).toBeVisible();
  await expect(page.locator("ins, [data-change=added]").filter({ hasText: "x" }).first()).toBeVisible();
});
