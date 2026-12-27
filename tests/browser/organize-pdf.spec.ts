import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { createPdfEditEngine } from "../../engines/pdfedit/js/pdfedit";

const results = (page: Page) => page.getByRole("region", { name: "Results" });
const tiles = (page: Page) => page.locator("#organize-pages > li");

/** A small, valid PDF with `pages` text pages labelled "<label> page <n>", with a correct cross-reference table. */
function makePdf(pages: number, label: string) {
  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${3 + i * 2} 0 R`).join(" ")}] /Count ${pages} >>`];
  for (let index = 0; index < pages; index++) {
    const text = `BT /F1 24 Tf 72 720 Td (${label} page ${index + 1}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + index * 2} 0 R ` +
      "/Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>");
    objects.push(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  }
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

const pdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });

/** The file as text, with compressed streams (page contents) unpacked so their words can be found. */
function words(data: Buffer) {
  const text = data.toString("latin1");
  const unpacked = [...text.matchAll(/stream\r?\n/g)].map((match) => {
    const start = match.index! + match[0].length;
    const end = text.indexOf("endstream", start);
    try {
      return inflateSync(data.subarray(start, end)).toString("latin1");
    } catch {
      return data.subarray(start, end).toString("latin1");
    }
  });
  return [text, ...unpacked].join("\n");
}

/** The page labels in the order their pages appear in the file. */
function labels(data: Buffer) {
  return [...words(data).matchAll(/\((\w+ page \d+)\) Tj/g)].map((match) => match[1]);
}

const pageObjects = (data: Buffer) => [...data.toString("latin1").matchAll(/\/Type\s*\/Page(?![a-zA-Z])/g)].length;

async function save(page: Page) {
  await page.getByRole("button", { name: "Save PDF" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), results(page).getByRole("link", { name: /^Download/ }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return { name: download.suggestedFilename(), data: Buffer.concat(chunks) };
}

const choose = (page: Page, label: string) => page.locator("#organize-pages").getByRole("button", { name: new RegExp(`^${label}[,]`) }).click();

test("organize: reorder, delete with undo, turn, add pages from another PDF and a blank page", async ({ page }) => {
  const wasm: string[] = [];
  page.on("request", (request) => { if (request.url().endsWith(".wasm")) wasm.push(request.url()); });
  await page.goto("/organize-pdf");
  expect(wasm).toEqual([]);
  await page.locator("#images").setInputFiles(pdf("report.pdf", makePdf(4, "Report")));
  await expect(tiles(page)).toHaveCount(4);
  // Page pictures are drawn as they come into view, about 120 px wide.
  await expect(tiles(page).first()).toHaveAttribute("data-drawn", "");
  expect(await tiles(page).first().locator("canvas").evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBe(120);
  // Only the page drawer loads before saving.
  expect(wasm.some((url) => /\/pdfedit\./.test(url))).toBe(false);

  await choose(page, "Page 3");
  await page.getByRole("button", { name: "Move to start" }).click();
  await expect(page.locator("#organize-status")).toContainText("now number 1 of 4");
  await choose(page, "Page 2");
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(tiles(page)).toHaveCount(3);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(tiles(page)).toHaveCount(4);
  await choose(page, "Page 2");
  await page.getByRole("button", { name: "Delete" }).click();
  await choose(page, "Page 4");
  await page.getByRole("button", { name: "Turn right" }).click();
  await expect(tiles(page).last()).toHaveAttribute("data-turn", "90");
  await page.getByRole("button", { name: "Move left" }).click();

  // Pages from another PDF go after the chosen page; a blank page after them.
  await choose(page, "Page 1");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Add pages from another PDF" }).click()]);
  await chooser.setFiles(pdf("extra.pdf", makePdf(2, "Extra")));
  await expect(tiles(page)).toHaveCount(5);
  await choose(page, "extra.pdf, page 2");
  await page.getByLabel("Blank page").selectOption("a4");
  await page.getByRole("button", { name: "Insert blank page" }).click();
  await expect(tiles(page)).toHaveCount(6);

  const { name, data } = await save(page);
  expect(name).toBe("report-organized.pdf");
  expect(wasm.some((url) => /\/pdfedit\.[0-9a-f]{16}\.wasm$/.test(url))).toBe(true);
  expect(pageObjects(data)).toBe(6);
  expect(labels(data)).toEqual(["Report page 3", "Report page 4", "Report page 1", "Extra page 1", "Extra page 2"]);
  expect(data.toString("latin1")).toMatch(/\/Rotate 90/);
  expect(data.toString("latin1")).toMatch(/\/MediaBox \[\s*0 0 595 842\s*\]/);
});

test("organize: drag a page to a new place", async ({ page }) => {
  await page.goto("/organize-pdf");
  await page.locator("#images").setInputFiles(pdf("three.pdf", makePdf(3, "Three")));
  await expect(tiles(page)).toHaveCount(3);
  const from = await tiles(page).nth(0).boundingBox();
  const to = await tiles(page).nth(1).boundingBox();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(from!.x + from!.width / 2 + 20, from!.y + from!.height / 2, { steps: 4 });
  await page.mouse.move(to!.x + to!.width * 0.8, to!.y + to!.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator("#organize-status")).toContainText("now number 2 of 3");
  const { data } = await save(page);
  expect(labels(data)).toEqual(["Three page 2", "Three page 1", "Three page 3"]);
});

test("organize: a PDF with a password asks for it; a wrong one says so; the saved copy has none", async ({ page }) => {
  const engine = await createPdfEditEngine(readFileSync("engines/pdfedit/build/pdfedit.wasm"));
  const locked = Buffer.from(engine.protect(new Uint8Array(makePdf(2, "Secret")), "Asha1990").bytes);
  await page.goto("/organize-pdf");
  await page.locator("#images").setInputFiles(pdf("locked.pdf", locked));
  const password = page.getByLabel("Password of locked.pdf");
  await expect(password).toBeVisible();
  await password.fill("asha1990");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.locator("#organize-status")).toContainText("That password doesn't open this PDF.");
  await password.fill("Asha1990");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(tiles(page)).toHaveCount(2);
  await expect(tiles(page).first()).toHaveAttribute("data-drawn", "");
  await choose(page, "Page 2");
  await page.getByRole("button", { name: "Move to start" }).click();
  const { data } = await save(page);
  expect(data.toString("latin1")).not.toContain("/Encrypt");
  expect(labels(data)).toEqual(["Secret page 2", "Secret page 1"]);
  // The password is not kept anywhere the page can see.
  expect(await page.evaluate(() => document.documentElement.outerHTML.includes("Asha1990") || JSON.stringify(localStorage).includes("Asha1990"))).toBe(false);
});
