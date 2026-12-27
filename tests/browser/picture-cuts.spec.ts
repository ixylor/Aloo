import { test, expect, type Page } from "@playwright/test";
import { download } from "./helpers";

const bands = async (page: Page, name: string, colours: string[], width = 900, height = 600) => {
  const b64 = await page.evaluate(({ colours, width, height }) => {
    const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height; const context = canvas.getContext("2d")!;
    colours.forEach((colour, i) => { context.fillStyle = colour; context.fillRect(Math.round(i * width / colours.length), 0, Math.ceil(width / colours.length), height); });
    return canvas.toDataURL("image/png").split(",")[1];
  }, { colours, width, height });
  return { name, mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
};
const look = (page: Page, data: Buffer, spots: [number, number][]) => page.evaluate(async ({ b64, spots }) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))])), { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext("2d")!; context.drawImage(bitmap, 0, 0);
  const name = ([r, g, b, a]: Uint8ClampedArray) => a < 10 ? "clear" : r > 180 && g < 90 && b < 90 ? "red" : g > 150 && r < 90 && b < 90 ? "green" : b > 180 && r < 90 && g < 90 ? "blue" : Math.min(r, g, b) > 240 ? "white" : "other";
  return { width, height, colours: spots.map(([x, y]) => name(context.getImageData(Math.min(width - 1, Math.floor(x * width)), Math.min(height - 1, Math.floor(y * height)), 1, 1).data)) };
}, { b64: data.toString("base64"), spots });
const input = (page: Page) => page.locator("input[type=file]").first();
const colours = ["#dc1e1e", "#1ebe1e", "#1e1edc"];

test("split: three parts across, numbered in order, one ZIP, and each part on its own", async ({ page }) => {
  await page.goto("/split-image");
  await input(page).setInputFiles(await bands(page, "banner.png", colours));
  await page.getByLabel("Across").fill("3");
  await page.getByLabel("Down").fill("1");
  await page.getByTestId("action").click();
  await expect(page.getByText("3 parts, 300 × 600 px each")).toBeVisible();
  for (const [index, colour] of ["red", "green", "blue"].entries()) {
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: `Download part ${index + 1}` }).click()]);
    expect(file.suggestedFilename()).toBe(`banner-part-${index + 1}.png`);
    const chunks: Buffer[] = []; for await (const chunk of (await file.createReadStream())!) chunks.push(chunk as Buffer);
    expect(await look(page, Buffer.concat(chunks), [[.02, .5], [.98, .5]])).toEqual({ width: 300, height: 600, colours: [colour, colour] });
  }
  const [zip] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download all (ZIP)" }).click()]);
  expect(zip.suggestedFilename()).toBe("banner-parts.zip");
  await page.getByLabel("Square parts").check();
  await page.getByTestId("action").click();
  await expect(page.getByText("3 parts, 300 × 300 px each")).toBeVisible();
  await page.getByLabel("Across").fill("40");
  await expect(page.getByText(/enter 1 to 10/i)).toBeVisible();
  await expect(page.getByRole("link", { name: /Download part/ })).toHaveCount(0);
});

test("join: side by side and one below the other, with a gap and in the chosen order", async ({ page }) => {
  await page.goto("/join-images");
  await input(page).setInputFiles([await bands(page, "red.png", [colours[0]], 400, 200), await bands(page, "blue.png", [colours[2]], 300, 300)]);
  await page.getByLabel("Gap (px)").fill("0");
  await page.getByTestId("action").click();
  await expect.poll(async () => look(page, (await download(page)).data, [[.1, .5], [.9, .5]])).toEqual({ width: 900, height: 300, colours: ["red", "blue"] });
  await page.getByRole("radio", { name: "One below the other" }).check();
  await page.getByTestId("action").click();
  await expect.poll(async () => look(page, (await download(page)).data, [[.5, .1], [.5, .9]])).toEqual({ width: 400, height: 600, colours: ["red", "blue"] });
  await page.getByRole("button", { name: "Move down" }).first().click();
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data, [[.5, .1], [.5, .9]])).colours).toEqual(["blue", "red"]);
  await page.getByLabel("Gap (px)").fill("40");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data, [[0, 0]])).height).toBe(640);
});

test("shapes: a round photo with clear corners, rounded corners, or a plain background", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/round-image");
  await input(page).setInputFiles(await bands(page, "me.png", [colours[0]], 900, 600));
  await page.getByTestId("action").click();
  const saved = await download(page);
  expect(saved.name).toBe("me-round.png");
  expect(await look(page, saved.data, [[.01, .01], [.99, .99], [.5, .02], [.5, .5]])).toEqual({ width: 600, height: 600, colours: ["clear", "clear", "red", "red"] });
  // Zooming in keeps a smaller square around the same middle; arrow keys then move it.
  await page.getByLabel("Zoom in").fill("200");
  await page.getByTestId("action").click();
  await expect.poll(async () => { const { width, height } = await look(page, (await download(page)).data, []); return [width, height]; }).toEqual([300, 300]);
  const crop = page.getByRole("button", { name: "Move crop square" }), before = (await crop.boundingBox())!;
  await crop.press("Shift+ArrowRight");
  await expect.poll(async () => (await crop.boundingBox())!.x).toBeGreaterThan(before.x);
  await page.getByLabel("Shape").selectOption("rounded");
  await page.getByTestId("action").click();
  await expect.poll(async () => look(page, (await download(page)).data, [[.001, .001], [.5, .01], [.5, .5]])).toEqual({ width: 900, height: 600, colours: ["clear", "red", "red"] });
  await page.getByLabel("Shape").selectOption("circle");
  await page.getByRole("combobox", { name: "Corners", exact: true }).selectOption("white");
  await page.getByTestId("action").click();
  await expect.poll(async () => (await look(page, (await download(page)).data, [[.01, .01], [.5, .5]])).colours).toEqual(["white", "red"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const path of ["/split-image", "/join-images", "/round-image"]) test(`${path}: a broken picture says so and nothing is sent`, async ({ page }) => {
  await page.goto(path);
  const sent: string[] = []; page.on("request", (request) => { if (/^http/.test(request.url()) && request.method() !== "GET") sent.push(request.url()); });
  await input(page).setInputFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.from("nope") });
  if (path === "/split-image") await page.getByTestId("action").click();
  await expect(page.getByText(/could not be opened/i)).toBeVisible();
  expect(sent).toEqual([]);
});
