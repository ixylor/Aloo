import { test, expect, type Page } from "@playwright/test";
import { origin } from "../../playwright.config";
import { getTool } from "../../packages/tool-registry/src/index";

const needs = (id: string) => test.skip(getTool(id)?.status !== "available", `${id} not built yet`);
const input = (page: Page) => page.getByRole("textbox").first();
const output = (page: Page) => page.getByRole("textbox", { name: "Result" });
const file = (name: string, data: string | Buffer, mimeType = "text/plain") =>
  ({ name, mimeType, buffer: Buffer.isBuffer(data) ? data : Buffer.from(data) });

async function downloaded(page: Page) {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /download as/i }).click()]);
  let text = "";
  for await (const chunk of (await dl.createReadStream())!) text += chunk.toString();
  return { name: dl.suggestedFilename(), text };
}

/** Puts a long text in the box at once, as pasting does. */
async function paste(page: Page, text: string, index = 0) {
  await page.getByRole("textbox").nth(index).evaluate((box: HTMLTextAreaElement, value) => {
    box.value = value;
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }, text);
}

test("word counter: Hindi, times, an opened file, and nothing sent anywhere", async ({ page }) => {
  needs("word-counter");
  const sent: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" || !r.url().startsWith(origin)) sent.push(r.url()); });
  await page.goto("/word-counter");
  await input(page).fill("मेरा नाम आशा है। मैं पढ़ती हूँ।");
  const stat = (name: string) => page.locator("dt", { hasText: new RegExp(`^${name}$`) }).locator("+ dd");
  await expect(stat("Words")).toHaveText("7");
  await expect(stat("Sentences")).toHaveText("2");
  await input(page).fill("word ".repeat(400));
  await expect(stat("Reading time")).toHaveText("2 min");
  await expect(stat("Speaking time")).toHaveText("3 min 5 sec");
  await page.locator("input[type=file]").first().setInputFiles(file("old.txt", Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x6f, 0x6b])));
  await expect(input(page)).toHaveValue("café ok");
  await expect(page.getByText(/isn't saved as UTF-8/)).toBeVisible();
  await expect(stat("Words")).toHaveText("2");
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(stat("Words")).toHaveText("0");
  expect(sent).toEqual([]);
});

test("a big text is worked on in the background", async ({ page }) => {
  needs("sort-text");
  test.setTimeout(60_000);
  const workers: string[] = [];
  page.on("worker", (w) => workers.push(w.url()));
  await page.goto("/sort-text");
  // Over 2 MB in 20,000 long lines (text boxes get slow with hundreds of thousands of lines).
  const lines = Array.from({ length: 20_000 }, (_, i) => `line ${20_000 - i} `.padEnd(110, "x"));
  await paste(page, lines.join("\n"));
  await expect(output(page)).toHaveValue(/^line 1 x+\nline 2 x+\nline 3 x+\n/, { timeout: 20_000 });
  expect((await output(page).inputValue()).endsWith(lines[0])).toBe(true);
  await page.getByRole("button", { name: "Z → A" }).click();
  await expect(output(page)).toHaveValue(/^line 20000 x+\nline 19999 x+\n/, { timeout: 20_000 });
  await expect(page.getByText("Working on a big text…")).toBeHidden();
  // The work ran off the main thread (the brief "Working…" note can be too quick to see).
  expect(workers.length).toBeGreaterThan(0);
});

test("json formatter: marks the line, goes to it, minifies, indents with tabs and downloads", async ({ page }) => {
  needs("json-formatter");
  await page.goto("/json-formatter");
  await input(page).fill('{\n  "a": 1,\n  "b": \n}');
  await expect(page.getByText('Line 4: Unexpected "}" here.')).toBeVisible();
  await expect(page.locator("mark")).toContainText("}");
  await expect(input(page)).toHaveAttribute("aria-invalid", "true");
  await page.getByRole("button", { name: "Go to line 4" }).click();
  expect(await input(page).evaluate((box: HTMLTextAreaElement) => box.value.slice(box.selectionStart, box.selectionEnd))).toBe("}");
  await input(page).fill('{"a":[1,2]}');
  await expect(page.getByText("Valid JSON.")).toBeVisible();
  await page.getByLabel("Indent").selectOption("tab");
  await expect(output(page)).toHaveValue('{\n\t"a": [\n\t\t1,\n\t\t2\n\t]\n}');
  await page.getByRole("button", { name: "Minify" }).click();
  await expect(output(page)).toHaveValue('{"a":[1,2]}');
  const { name, text } = await downloaded(page);
  expect(name).toBe("formatted.json");
  expect(text).toBe('{"a":[1,2]}');
});

test("csv to json: finds the separator, previews rows, and works without column names", async ({ page }) => {
  needs("csv-to-json");
  await page.goto("/csv-to-json");
  const rows = ["name;city", ...Array.from({ length: 60 }, (_, i) => `P${i};"Pune; MH"`)];
  await input(page).fill(rows.join("\n"));
  await expect(page.getByText(/60 rows, showing the first 50\. Separator found: semicolon\./)).toBeVisible();
  await expect(page.locator(".preview tbody tr")).toHaveCount(50);
  await expect(page.locator(".preview th").first()).toHaveText("name");
  await expect(output(page)).toHaveValue(/"city": "Pune; MH"/);
  await page.getByLabel("First row is column names").uncheck();
  await expect(output(page)).toHaveValue(/^\[\n {2}\[\n {4}"name",\n {4}"city"\n {2}\],/);
  await input(page).fill('a,b\n"x');
  await expect(page.getByText(/missing its closing quote/)).toBeVisible();
});

test("json to csv: semicolons, no column names, preview, and a plain error", async ({ page }) => {
  needs("json-to-csv");
  await page.goto("/json-to-csv");
  await input(page).fill('[{"name":"Asha","n":1},{"name":"Ravi; K","n":2}]');
  await page.getByLabel("Separator").selectOption(";");
  await expect(output(page)).toHaveValue('name;n\nAsha;1\n"Ravi; K";2');
  await expect(page.locator(".preview td").first()).toHaveText("Asha");
  await page.getByLabel("First row is column names").uncheck();
  await expect(output(page)).toHaveValue('Asha;1\n"Ravi; K";2');
  const { name, text } = await downloaded(page);
  expect(name).toBe("converted.csv");
  expect(text).toBe('\uFEFFAsha;1\n"Ravi; K";2');
  await input(page).fill('{"a":');
  await expect(page.getByText(/isn't valid JSON/)).toBeVisible();
});

test("base64: decode, a plain error, and a file as a data URL", async ({ page }) => {
  needs("base64");
  await page.goto("/base64");
  await page.getByRole("button", { name: "Decode" }).click();
  await input(page).fill("4KSo4KSu4KS44KWN4KSk4KWH");
  await expect(output(page)).toHaveValue("नमस्ते");
  await input(page).fill("not base64!");
  await expect(page.getByText(/isn't valid Base64/)).toBeVisible();
  await page.getByLabel(/as a data URL/i).check();
  await page.getByRole("button", { name: "Choose a file" }).setInputFiles(file("dot.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]), "image/png"));
  await expect(output(page)).toHaveValue("data:image/png;base64,iVBORw==");
  await expect(input(page)).toHaveValue("");
});

test("url encode: a whole link keeps its signs, decoding reports bad codes", async ({ page }) => {
  needs("url-encode");
  await page.goto("/url-encode");
  await page.getByLabel(/a whole link/i).check();
  await input(page).fill("https://example.com/a b?q=chai & samosa");
  await expect(output(page)).toHaveValue("https://example.com/a%20b?q=chai%20&%20samosa");
  await page.getByRole("button", { name: "Decode" }).click();
  await input(page).fill("100%");
  await expect(page.getByText(/% sign that isn't followed by a valid code/)).toBeVisible();
});

test("remove duplicate lines: options and counts", async ({ page }) => {
  needs("remove-duplicate-lines");
  await page.goto("/remove-duplicate-lines");
  await input(page).fill("Apple\napple \n\nBanana\n\napple");
  await expect(output(page)).toHaveValue("Apple\napple \n\nBanana\napple");
  await expect(page.getByText("1 duplicate removed.")).toBeVisible();
  await page.getByLabel(/ignore case/i).check();
  await page.getByLabel(/trim spaces/i).check();
  await page.getByLabel(/remove empty lines/i).check();
  await expect(output(page)).toHaveValue("Apple\nBanana");
  await expect(page.getByText("2 duplicates removed, 2 empty lines removed.")).toBeVisible();
});

test("case converter: every case button", async ({ page }) => {
  needs("case-converter");
  await page.goto("/case-converter");
  await input(page).fill("Hello big World");
  for (const [name, value] of [["UPPER CASE", "HELLO BIG WORLD"], ["lower case", "hello big world"], ["Sentence case", "Hello big world"],
    ["camelCase", "helloBigWorld"], ["snake_case", "hello_big_world"], ["kebab-case", "hello-big-world"]]) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(output(page)).toHaveValue(value);
  }
});

test("text compare: summary, both views, and the changes as text", async ({ page }) => {
  needs("text-compare");
  await page.goto("/text-compare");
  await page.getByRole("textbox", { name: "Original" }).fill("one\ntwo\nthree");
  await page.getByRole("textbox", { name: "Changed" }).fill("one\n2\nthree\nfour");
  await expect(page.getByRole("heading", { name: "2 lines added, 1 removed" })).toBeVisible();
  await expect(page.locator("table del")).toHaveText("two");
  await page.getByLabel("In one column").check();
  await expect(page.locator(".row ins")).toHaveText(["2", "four"]);
  await expect(page.locator(".row del")).toHaveText("two");
  const { text } = await downloaded(page);
  expect(text).toBe("  one\n- two\n+ 2\n  three\n+ four");
  await page.getByRole("button", { name: "Open a text file for Changed" }).setInputFiles(file("b.txt", "one\ntwo\nthree"));
  await expect(page.getByRole("heading", { name: "The texts are the same." })).toBeVisible();
});
