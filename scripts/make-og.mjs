// Draws the picture shown when someone shares a link to the site: apps/web/public/og.png, 1200 x 630.
// Run once after changing it: node scripts/make-og.mjs
import { chromium } from "@playwright/test";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(`<style>
  body { margin: 0; height: 630px; background: #1a1b4b; color: #fff; font-family: system-ui, "Segoe UI", sans-serif; display: grid; align-content: center; padding-inline: 96px }
  .logo { display: flex; align-items: center; font-size: 150px; font-weight: 800; letter-spacing: -.05em; line-height: 1 }
  .dot, .ring { width: 84px; height: 84px; border-radius: 50%; box-sizing: border-box; margin-top: 34px }
  .dot { background: #ffb020; margin-left: 10px } .ring { border: 18px solid #fff; margin-left: 4px }
  h1 { font-size: 60px; margin: 44px 0 14px; letter-spacing: -.02em } p { font-size: 34px; margin: 0; color: #d5d6ea }
</style><div class="logo">all<span class="dot"></span><span class="ring"></span></div><h1>All your tools. One place.</h1><p>Photos, PDFs, forms and prints. Your files stay on your device.</p>`);
await page.screenshot({ path: "apps/web/public/og.png" });
await browser.close();
