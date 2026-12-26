import type { Page } from "@playwright/test";

export async function makeImage(page: Page, w: number, h: number, type = "image/jpeg"): Promise<Buffer> {
  const b64 = await page.evaluate(async ([w, h, type]) => {
    const c = new OffscreenCanvas(w as number, h as number); const g = c.getContext("2d")!;
    for (let x = 0; x < (w as number); x += 8) { g.fillStyle = `hsl(${x % 360} 70% 50%)`; g.fillRect(x, 0, 8, h as number); }
    const u = new Uint8Array(await (await c.convertToBlob({ type: type as string, quality: 0.9 })).arrayBuffer());
    let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s);
  }, [w, h, type] as const);
  return Buffer.from(b64, "base64");
}

export async function download(page: Page): Promise<{ name: string; data: Buffer }> {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: /download/i }).first().click()]);
  const chunks: Buffer[] = []; for await (const c of (await dl.createReadStream())!) chunks.push(c as Buffer);
  return { name: dl.suggestedFilename(), data: Buffer.concat(chunks) };
}

export async function imageInfo(page: Page, data: Buffer): Promise<{ width: number; height: number }> {
  return page.evaluate(async (b64) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < u.length; i++) u[i] = bin.charCodeAt(i);
    const b = await createImageBitmap(new Blob([u])); return { width: b.width, height: b.height };
  }, data.toString("base64"));
}

/** JPEG with an APP1 Exif segment containing a fake GPS tag, followed by a real image. */
export function withExif(jpeg: Buffer): Buffer {
  const exifBody = Buffer.concat([Buffer.from("Exif\0\0"), Buffer.from("MM\0*\0\0\0\x08"), Buffer.from("GPS 28.6139N 77.2090E camera=TestCam")]);
  const len = exifBody.length + 2;
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, len >> 8, len & 255]), exifBody]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}
