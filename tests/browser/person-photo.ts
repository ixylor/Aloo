import type { Page } from "@playwright/test";

/** A drawn person (head, hair, face, neck and shoulders) in front of a busy, out-of-focus wall. 640 x 800 PNG. */
export async function personPhoto(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(async () => {
    const w = 640, h = 800;
    const c = new OffscreenCanvas(w, h); const g = c.getContext("2d")!;
    // Textured wall, softly out of focus.
    const wall = new OffscreenCanvas(w, h); const t = wall.getContext("2d")!;
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    t.fillStyle = "#7d8f6a"; t.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { t.fillStyle = `hsl(${80 + rnd() * 60} ${20 + rnd() * 30}% ${30 + rnd() * 40}%)`; t.beginPath(); t.arc(rnd() * w, rnd() * h, 6 + rnd() * 30, 0, 7); t.fill(); }
    g.filter = "blur(6px)"; g.drawImage(wall, 0, 0); g.filter = "none";
    const cx = w / 2;
    // Shoulders and shirt.
    let grad = g.createLinearGradient(0, h * 0.55, 0, h); grad.addColorStop(0, "#2d4f8f"); grad.addColorStop(1, "#1b2f57");
    g.fillStyle = grad; g.beginPath(); g.moveTo(w * 0.08, h); g.bezierCurveTo(w * 0.1, h * 0.66, w * 0.3, h * 0.6, cx, h * 0.6); g.bezierCurveTo(w * 0.7, h * 0.6, w * 0.9, h * 0.66, w * 0.92, h); g.fill();
    // Neck.
    g.fillStyle = "#b9805c"; g.fillRect(cx - 45, h * 0.45, 90, h * 0.17);
    g.fillStyle = "#e6e6e6"; g.beginPath(); g.moveTo(cx - 60, h * 0.6); g.lineTo(cx, h * 0.7); g.lineTo(cx + 60, h * 0.6); g.fill();
    // Head.
    grad = g.createRadialGradient(cx - 25, h * 0.3, 10, cx, h * 0.33, 130); grad.addColorStop(0, "#e2a982"); grad.addColorStop(1, "#a86d4a");
    g.fillStyle = grad; g.beginPath(); g.ellipse(cx, h * 0.33, 92, 120, 0, 0, 7); g.fill();
    // Ears.
    g.fillStyle = "#b67a55"; g.beginPath(); g.ellipse(cx - 92, h * 0.34, 14, 26, 0, 0, 7); g.ellipse(cx + 92, h * 0.34, 14, 26, 0, 0, 7); g.fill();
    // Hair.
    g.fillStyle = "#24170f"; g.beginPath(); g.ellipse(cx, h * 0.25, 100, 70, 0, Math.PI, 0); g.fill(); g.fillRect(cx - 100, h * 0.25 - 2, 200, 20);
    // Eyes, brows, nose, mouth.
    for (const s of [-1, 1]) {
      g.fillStyle = "#fff"; g.beginPath(); g.ellipse(cx + s * 36, h * 0.32, 16, 8, 0, 0, 7); g.fill();
      g.fillStyle = "#3b2414"; g.beginPath(); g.arc(cx + s * 36, h * 0.32, 6, 0, 7); g.fill();
      g.strokeStyle = "#2a1a10"; g.lineWidth = 6; g.beginPath(); g.moveTo(cx + s * 18, h * 0.295); g.lineTo(cx + s * 54, h * 0.29); g.stroke();
    }
    g.strokeStyle = "#8f5a3c"; g.lineWidth = 4; g.beginPath(); g.moveTo(cx, h * 0.33); g.lineTo(cx - 8, h * 0.38); g.lineTo(cx + 6, h * 0.385); g.stroke();
    g.fillStyle = "#a2473f"; g.beginPath(); g.ellipse(cx, h * 0.42, 26, 7, 0, 0, 7); g.fill();
    const u = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
    let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s);
  });
  return Buffer.from(b64, "base64");
}