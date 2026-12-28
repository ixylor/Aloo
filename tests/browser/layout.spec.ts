import { test, expect, type Page } from "@playwright/test";

const small = (b64: string) => Buffer.from(b64, "base64");
async function picture(page: Page, name: string) {
  return { name, mimeType: "image/jpeg", buffer: small(await page.evaluate(async () => {
    const c = new OffscreenCanvas(600, 400); const g = c.getContext("2d")!; g.fillStyle = "#58a"; g.fillRect(0, 0, 600, 400);
    return btoa(String.fromCharCode(...new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg" })).arrayBuffer())));
  })) };
}
function pdf() {
  const text = "BT /F1 28 Tf 60 700 Td (Page) Tj ET";
  const parts = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Count 1 /Kids [4 0 R] >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>", `<< /Length ${text.length} >>\nstream\n${text}\nendstream`];
  let out = "%PDF-1.4\n"; const at: number[] = [];
  parts.forEach((part, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${part}\nendobj\n`; });
  const start = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return { name: "one.pdf", mimeType: "application/pdf", buffer: Buffer.from(out, "latin1") };
}

for (const [id, shown] of [["crop-pdf", "#crop-stage canvas"], ["redact-pdf", "#redact-stage canvas"], ["sign-pdf", "#sign-page-picture"], ["organize-pdf", "#organize-pages"]]) {
  test(`${id}: the page stands in the main area`, async ({ page }) => {
    await page.goto(`/${id}`);
    await page.locator("input[type=file]#images, #drop-image input[type=file]").first().setInputFiles(pdf());
    const drawn = page.locator(`.stage ${shown}`);
    await expect(drawn).toBeVisible();
    if ((page.viewportSize()?.width ?? 0) > 1200 && id !== "organize-pdf") expect((await drawn.boundingBox())!.width).toBeGreaterThan(320);
  });
}

test("labels: the boxes of an own size have room and do not touch", async ({ page }) => {
  await page.goto("/labels");
  await page.getByLabel("Label size").selectOption("own");
  const boxes = [];
  for (const name of ["Width (mm)", "Height (mm)", "Across", "Down", "Gap across (mm)", "Gap down (mm)"]) boxes.push((await page.getByLabel(name, { exact: true }).boundingBox())!);
  const card = (await page.locator("[data-own-size]").boundingBox())!;
  for (const [i, a] of boxes.entries()) {
    expect(a.x + a.width).toBeLessThanOrEqual(card.x + card.width + 1);
    for (const b of boxes.slice(i + 1)) {
      const over = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;
      expect(over).toBe(false);
    }
  }
});

test("collage: no empty box, and the main button is the dark one", async ({ page }) => {
  await page.goto("/collage-maker");
  await page.locator("input[type=file]").first().setInputFiles([await picture(page, "a.jpg"), await picture(page, "b.jpg")]);
  await expect(page.getByTestId("action")).toBeEnabled();
  await expect(page.locator("#collage-result")).toBeHidden();
  const [button, words] = await page.getByTestId("action").evaluate((node) => { const s = getComputedStyle(node); return [s.backgroundColor, s.color].map((c) => c.match(/\d+/g)!.slice(0, 3).reduce((sum, n) => sum + Number(n), 0)); });
  expect(button).toBeLessThan(words);
  await page.getByTestId("action").click();
  await expect(page.locator("#collage-result")).toBeVisible();
});

test("social media: the frame shows only when the photo is cut to fill", async ({ page }) => {
  await page.goto("/social-size");
  await page.locator("input[type=file]").first().setInputFiles(await picture(page, "a.jpg"));
  await expect(page.locator(".stage .crop-preview img")).toBeVisible();
  await expect(page.locator("#crop-frame")).toBeHidden();
  await page.getByLabel("Space around").selectOption("crop");
  await expect(page.locator("#crop-frame")).toBeVisible();
});

test("the chosen half of a switch fills its half", async ({ page }) => {
  await page.goto("/gst-calculator");
  const [bar, half] = await page.locator(".either").first().evaluate((node) => [node.clientWidth, (node.querySelector("label") as HTMLElement).offsetWidth]);
  expect(half).toBeGreaterThan(bar / 2 - 12);
});
