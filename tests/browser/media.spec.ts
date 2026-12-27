import { test, expect, type Page } from "@playwright/test";
import { download } from "./helpers";
import { makeGif, makeWav, wavSamples } from "../unit/media-fixtures";

const results = (page: Page) => page.getByRole("region", { name: "Results" });

/** Records a short WebM (VP8) of moving stripes from a canvas in the page. */
async function recordVideo(page: Page, seconds = 2): Promise<Buffer> {
  const b64 = await page.evaluate(async (seconds) => {
    const canvas = document.createElement("canvas");
    canvas.width = 320; canvas.height = 240;
    const g = canvas.getContext("2d")!;
    const stream = canvas.captureStream(25);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8" });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    const done = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start();
    const started = performance.now();
    await new Promise<void>((resolve) => {
      const frame = () => {
        const t = (performance.now() - started) / 1000;
        for (let x = 0; x < 320; x += 20) {
          g.fillStyle = `hsl(${(x + t * 200) % 360} 80% 50%)`;
          g.fillRect(x, 0, 20, 240);
        }
        g.fillStyle = "#fff";
        g.fillRect((t * 120) % 300, 100, 20, 40);
        if (t < seconds) requestAnimationFrame(frame); else resolve();
      };
      frame();
    });
    recorder.stop();
    await done;
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let s = ""; for (const x of bytes) s += String.fromCharCode(x); return btoa(s);
  }, seconds);
  return Buffer.from(b64, "base64");
}

/** Records a short Opus-in-WebM tone with MediaRecorder. */
async function recordSound(page: Page, seconds = 2): Promise<Buffer> {
  const b64 = await page.evaluate(async (seconds) => {
    const context = new AudioContext();
    const tone = context.createOscillator();
    const out = context.createMediaStreamDestination();
    tone.connect(out);
    tone.start();
    const recorder = new MediaRecorder(out.stream, { mimeType: "audio/webm;codecs=opus" });
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    const done = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.start();
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    recorder.stop();
    await done;
    tone.stop();
    await context.close();
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
    let s = ""; for (const x of bytes) s += String.fromCharCode(x); return btoa(s);
  }, seconds);
  return Buffer.from(b64, "base64");
}

function watchWasm(page: Page) {
  const loaded: string[] = [];
  page.on("request", (request) => { if (/\.wasm$/.test(request.url())) loaded.push(request.url()); });
  return loaded;
}

const gifSize = (data: Buffer) => [data.readUInt16LE(6), data.readUInt16LE(8)];

test.describe("Video to GIF", () => {
  test("turns part of a recorded WebM into a GIF at the chosen width, with a size estimate", async ({ page }) => {
    test.setTimeout(90000);
    const wasm = watchWasm(page);
    await page.goto("/video-to-gif");
    const video = await recordVideo(page);
    expect(wasm).toHaveLength(0);
    await page.locator("#images").setInputFiles({ name: "stripes.webm", mimeType: "video/webm", buffer: video });
    await expect(page.locator("#gif-file")).toContainText("stripes.webm");
    // The preview plays from the chosen file.
    await expect.poll(() => page.locator("#gif-video").evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(0);
    await expect(page.locator("#gif-noplay")).toBeHidden();
    expect(wasm.some((url) => /\/wasm\/media\.[0-9a-f]{16}\.wasm$/.test(url))).toBe(true);
    await page.getByLabel("Start (seconds)").fill("0.2");
    await page.getByLabel("End (seconds)").fill("1.4");
    await page.getByLabel("End (seconds)").press("Tab");
    await page.getByLabel("Width").selectOption("320");
    await page.getByLabel("Frames a second").selectOption("10");
    await expect(page.locator("#gif-length")).toContainText("320 × 240 pixels · 12 frames");
    await expect(page.locator("#gif-estimate")).toContainText(/About .* \(worked out by making the first 1\.2 s\)/, { timeout: 30000 });
    await page.getByRole("button", { name: "Make GIF" }).click();
    await expect(results(page).locator("[data-state=done]")).toBeVisible({ timeout: 60000 });
    await expect(results(page).getByRole("img")).toBeVisible();
    const { name, data } = await download(page);
    expect(name).toBe("stripes.gif");
    expect(data.subarray(0, 6).toString("latin1")).toBe("GIF89a");
    expect(gifSize(data)).toEqual([320, 240]);
    const frames = data.toString("latin1").split("\x21\xf9\x04").length - 1;
    expect(frames).toBeGreaterThanOrEqual(10);
    expect(frames).toBeLessThanOrEqual(13);
  });

  test("works on a GIF too, and says plainly when a file has no video or can't be opened", async ({ page }) => {
    await page.goto("/video-to-gif");
    const picker = page.locator("#images");
    await picker.setInputFiles({ name: "moving.gif", mimeType: "image/gif", buffer: Buffer.from(makeGif(200, 100, 20)) });
    await expect(page.locator("#gif-file")).toContainText("moving.gif");
    await page.getByLabel("Width").selectOption("1920");
    await page.getByRole("button", { name: "Make GIF" }).click();
    await expect(results(page).locator("[data-state=done]")).toBeVisible({ timeout: 30000 });
    expect(gifSize((await download(page)).data)).toEqual([200, 100]);

    await picker.setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: Buffer.from(makeWav(1)) });
    await expect(page.locator("#gif-status")).toHaveText("This file has no video.");
    await expect(page.locator("#gif-clip")).toBeHidden();
    await picker.setInputFiles({ name: "notes.mp4", mimeType: "video/mp4", buffer: Buffer.from("just some words, not a video at all") });
    await expect(page.locator("#gif-status")).toContainText("can't be opened here");
  });
});

test.describe("Trim audio", () => {
  test("cuts a WAV to the exact samples and keeps WAV", async ({ page }) => {
    const wasm = watchWasm(page);
    await page.goto("/trim-audio");
    expect(wasm).toHaveLength(0);
    await page.locator("#images").setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: Buffer.from(makeWav(4)) });
    await expect(page.locator("#trim-file")).toContainText("tone.wav");
    await expect(page.locator("#trim-status")).toHaveText("", { timeout: 20000 });
    await expect.poll(() => page.locator("#trim-audio").evaluate((a: HTMLAudioElement) => a.duration)).toBeCloseTo(4, 1);
    await expect(page.getByLabel("Format")).toHaveValue("same");
    await expect(page.getByLabel("Format").locator("option").first()).toHaveText("Same as the original (WAV)");
    await page.getByLabel("Start (seconds)").fill("1");
    await page.getByLabel("End (seconds)").fill("2.5");
    await expect(page.locator("#trim-length")).toContainText("Keeping 0:01.0 to 0:02.5 (0:01.5)");
    await page.getByRole("button", { name: "Trim audio" }).click();
    await expect(results(page).locator("[data-state=done]")).toBeVisible({ timeout: 30000 });
    const { name, data } = await download(page);
    expect(name).toBe("tone-trimmed.wav");
    expect(wavSamples(new Uint8Array(data)).length).toBe(66150);
  });

  test("drags the edges on the waveform, fades, and saves FLAC", async ({ page }) => {
    await page.goto("/trim-audio");
    await page.locator("#images").setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: Buffer.from(makeWav(4)) });
    await expect(page.locator("#trim-status")).toHaveText("", { timeout: 20000 });
    const wave = page.getByRole("img", { name: /waveform/i });
    const box = (await wave.boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 4, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    const start = Number(await page.getByLabel("Start (seconds)").inputValue());
    expect(start).toBeGreaterThan(0.9);
    expect(start).toBeLessThan(1.1);
    await page.getByLabel("Fade in (seconds)").fill("0.5");
    await page.getByLabel("Fade out (seconds)").fill("0.5");
    await page.getByLabel("Format").selectOption("flac");
    await page.getByRole("button", { name: "Trim audio" }).click();
    await expect(results(page).locator("[data-state=done]")).toBeVisible({ timeout: 30000 });
    const { name, data } = await download(page);
    expect(name).toBe("tone-trimmed.flac");
    expect(data.subarray(0, 4).toString("latin1")).toBe("fLaC");
    await page.getByLabel("Fade in (seconds)").fill("5");
    await expect(page.locator("#trim-length")).toHaveText("The fades are longer than the part you keep.");
    await expect(page.getByRole("button", { name: "Trim audio" })).toBeDisabled();
  });

  test("copies a recorded Opus WebM without re-encoding, and says when there is no sound", async ({ page }) => {
    test.setTimeout(60000);
    await page.goto("/trim-audio");
    const sound = await recordSound(page, 2);
    await page.locator("#images").setInputFiles({ name: "voice.webm", mimeType: "audio/webm", buffer: sound });
    await expect(page.locator("#trim-file")).toContainText("voice.webm");
    await expect(page.getByLabel("Format").locator("option").first()).toHaveText("Same as the original (WEBM, no quality loss)");
    await page.getByLabel("Start (seconds)").fill("0.5");
    await page.getByRole("button", { name: "Trim audio" }).click();
    await expect(results(page).locator("[data-state=done]")).toBeVisible({ timeout: 30000 });
    const { name, data } = await download(page);
    expect(name).toBe("voice-trimmed.webm");
    expect(data.readUInt32BE(0)).toBe(0x1a45dfa3);
    // With a fade the WebM is made again as Opus.
    await page.getByLabel("Fade in (seconds)").fill("0.2");
    await expect(page.getByLabel("Format").locator("option").first()).toHaveText("Same as the original (OPUS)");

    await page.locator("#images").setInputFiles({ name: "moving.gif", mimeType: "image/gif", buffer: Buffer.from(makeGif(16, 16, 3)) });
    await expect(page.locator("#trim-status")).toHaveText("This file has no sound.");
  });
});
