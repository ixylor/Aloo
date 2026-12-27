import { test, expect, type Page } from "@playwright/test";

/** An A4 page with a red card and a blue card low on the page, as official card PDFs have them. */
const cardWidth = 85.6 / 25.4 * 72, cardHeight = 54 / 25.4 * 72, bottom = 90, redX = 45, blueX = 305;
function cardPdf(pages = 1) {
  const draw = `0.86 0.12 0.12 rg ${redX} ${bottom} ${cardWidth} ${cardHeight} re f 0.12 0.12 0.86 rg ${blueX} ${bottom} ${cardWidth} ${cardHeight} re f`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "", `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`, "<< /Length 0 >>\nstream\n\nendstream"];
  const kids: string[] = [];
  // The cards are on the last page; any page before it is empty.
  for (let page = 1; page <= pages; page++) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << >> /Contents ${page === pages ? 3 : 4} 0 R >>`);
    kids.push(`${objects.length} 0 R`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages} >>`;
  let text = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => { const at = text.length; text += `${index + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const start = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return { name: "card.pdf", mimeType: "application/pdf", buffer: Buffer.from(text, "latin1") };
}

async function bytes(download: import("@playwright/test").Download) {
  const chunks: Buffer[] = []; for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/** Drags the four corners onto a card, given where it is on the page in points. */
async function mark(page: Page, side: "Front" | "Back", x: number) {
  const shown = page.getByRole("img", { name: `${side} photo` });
  await expect.poll(() => shown.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth)).toBeGreaterThan(0);
  const box = (await shown.boundingBox())!;
  const top = 842 - bottom - cardHeight;
  for (const [name, px, py] of [["Top left corner", x, top], ["Top right corner", x + cardWidth, top], ["Bottom right corner", x + cardWidth, top + cardHeight], ["Bottom left corner", x, top + cardHeight]] as const) {
    const handle = (await page.getByRole("button", { name }).boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + px / 595 * box.width, box.y + py / 842 * box.height, { steps: 4 });
    await page.mouse.up();
  }
  await page.getByRole("button", { name: "Done" }).click();
}

function colours(page: Page, data: Buffer, spots: [number, number][]) {
  return page.evaluate(async ({ b64, spots }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))]));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    return spots.map(([x, y]) => { const [r, g, b] = context.getImageData(Math.round(x / 25.4 * 300), Math.round(y / 25.4 * 300), 1, 1).data; return r > 170 && b < 90 ? "red" : b > 170 && r < 90 ? "blue" : Math.min(r, g, b) > 240 ? "white" : "other"; });
  }, { b64: data.toString("base64"), spots });
}
const left = (210 - 85.6 * 2 - 4) / 2, middle = 297 / 2;

test("a locked card PDF: asks for its password on the page, then both sides are cut from it at true size", async ({ page }) => {
  await page.goto("/protect-pdf");
  await page.locator("#images").setInputFiles(cardPdf());
  await page.getByLabel("Password", { exact: true }).fill("ASHA1990");
  await page.getByLabel("Type it again").fill("ASHA1990");
  await page.getByRole("button", { name: "Protect PDF" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /^Download/ }).first().click()]);
  const locked = { name: "eaadhaar.pdf", mimeType: "application/pdf", buffer: await bytes(download) };

  await page.goto("/id-card-print");
  const sent: string[] = [], asked: string[] = [];
  page.on("request", (request) => { if (/^http/.test(request.url())) { asked.push(request.url()); if (request.method() !== "GET") sent.push(request.url()); } });
  await page.getByLabel("Front of the card").setInputFiles(locked);
  const password = page.getByLabel("Password of this PDF");
  await expect(password).toBeFocused();
  await expect(page.getByText("eaadhaar.pdf needs its password.")).toBeVisible();
  await expect(password).toHaveAttribute("type", "password");
  await password.fill("asha1990");
  await page.getByRole("button", { name: "Open PDF" }).click();
  await expect(page.getByText(/password is not right/i)).toBeVisible();
  await password.fill("ASHA1990");
  await page.keyboard.press("Enter");

  // The page is much bigger than the card, so marking the card comes straight up.
  await expect(page.getByRole("dialog")).toBeVisible();
  await mark(page, "Front", redX);
  await expect(password).toBeHidden();
  await expect(page.getByText("1 card on 1 sheet")).toBeVisible();

  // The back is usually on the same page: no second file, no second password.
  await page.getByRole("button", { name: "Use the same page for the back" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await mark(page, "Back", blueX);

  const [jpg] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download JPG" }).click()]);
  expect(await colours(page, await bytes(jpg), [
    [left + 42.8, middle], [left + 2, middle - 25], [left + 83.6, middle + 25],
    [left + 89.6 + 42.8, middle], [left + 89.6 + 2, middle - 25], [left + 89.6 + 83.6, middle + 25], [left + 87.6, middle], [3, 3],
  ])).toEqual(["red", "red", "red", "blue", "blue", "blue", "white", "white"]);

  expect(sent).toEqual([]);
  expect(asked.join(" ")).not.toMatch(/asha1990/i);
  const kept = await page.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, await indexedDB.databases(), await caches.keys()]) + document.documentElement.outerHTML);
  expect(kept).not.toMatch(/asha1990/i);
  expect(await password.count() ? await password.inputValue() : "").toBe("");
});

test("a PDF with several pages lets you pick the page; a damaged one says so; photos still work", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/id-card-print");
  const engine: string[] = [];
  page.on("request", (request) => { if (request.url().includes("pdfrender")) engine.push(request.url()); });
  await page.getByLabel("Front of the card").setInputFiles({ name: "bad.pdf", mimeType: "application/pdf", buffer: Buffer.from("nope") });
  await expect(page.getByText(/bad\.pdf: /)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();

  await page.getByLabel("Front of the card").setInputFiles(cardPdf(3));
  const choice = page.getByLabel("Page of the PDF");
  await expect(choice).toBeVisible();
  await expect(choice.getByRole("option")).toHaveText(["Page 1", "Page 2", "Page 3"]);
  await choice.selectOption("3");
  await page.getByRole("button", { name: "Use this page" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("1 card on 1 sheet")).toBeVisible();
  expect(engine.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("a card from photos never loads the PDF engine", async ({ page }) => {
  await page.goto("/id-card-print");
  const engine: string[] = [];
  page.on("request", (request) => { if (request.url().includes("pdfrender")) engine.push(request.url()); });
  const b64 = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 856; c.height = 540; c.getContext("2d")!.fillRect(0, 0, 856, 540); return c.toDataURL("image/png").split(",")[1]; });
  await page.getByLabel("Front of the card").setInputFiles({ name: "front.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") });
  await expect(page.getByText("1 card on 1 sheet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Use the same page for the back" })).toBeHidden();
  expect(engine).toEqual([]);
});
