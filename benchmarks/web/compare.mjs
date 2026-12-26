// Page-weight and loading benchmark: Alloo vs. similar online tools.
// Loads each page cold in Chromium (no cache), N runs, reports medians.
// Usage: node benchmarks/web/compare.mjs [--runs 3] [--profile desktop|mobile] [--only alloo]
// Only public pages are loaded. No files are uploaded anywhere.
import { chromium } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const RUNS = Number(opt("runs", 3));
const PROFILE = opt("profile", "desktop");
const ONLY = opt("only", "");
const ALLOO = opt("alloo", "http://localhost:4322");

const TARGETS = [
  { name: "Alloo – home", url: `${ALLOO}/` },
  { name: "Alloo – compress image", url: `${ALLOO}/compress-image` },
  { name: "TinyPNG", url: "https://tinypng.com/" },
  { name: "iLoveIMG – compress", url: "https://www.iloveimg.com/compress-image" },
  { name: "iLovePDF – home", url: "https://www.ilovepdf.com/" },
  { name: "Squoosh", url: "https://squoosh.app/" },
  { name: "Smallpdf – home", url: "https://smallpdf.com/" },
  { name: "remove.bg", url: "https://www.remove.bg/" },
  { name: "CloudConvert", url: "https://cloudconvert.com/" },
].filter((t) => !ONLY || t.name.toLowerCase().includes(ONLY.toLowerCase()));

// Network/CPU profiles (similar to Lighthouse presets).
const PROFILES = {
  desktop: { viewport: { width: 1350, height: 940 }, mobile: false, net: null, cpu: 1 },
  mobile: {
    viewport: { width: 412, height: 823 }, mobile: true, cpu: 4,
    net: { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 },
  },
};
const P = PROFILES[PROFILE];

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

async function measure(browser, url) {
  const ctx = await browser.newContext({ viewport: P.viewport, isMobile: P.mobile, hasTouch: P.mobile, serviceWorkers: "block" });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  if (P.net) await cdp.send("Network.emulateNetworkConditions", P.net);
  if (P.cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: P.cpu });

  const reqs = new Map();
  let bytes = 0, jsBytes = 0, count = 0;
  const hosts = new Set();
  cdp.on("Network.responseReceived", (e) => reqs.set(e.requestId, { type: e.type, url: e.response.url }));
  cdp.on("Network.loadingFinished", (e) => {
    count++; bytes += e.encodedDataLength;
    const r = reqs.get(e.requestId);
    if (r?.type === "Script") jsBytes += e.encodedDataLength;
    try { if (r) hosts.add(new URL(r.url).hostname); } catch {}
  });

  await page.addInitScript(() => {
    window.__m = { lcp: 0, tbt: 0 };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.tbt += Math.max(0, e.duration - 50); }).observe({ type: "longtask", buffered: true });
  });

  const t0 = Date.now();
  let error = null;
  try {
    await page.goto(url, { waitUntil: "load", timeout: 60000 });
    await page.waitForTimeout(3000); // let late scripts / LCP settle
  } catch (e) { error = String(e.message).split("\n")[0]; }
  const m = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const fcp = performance.getEntriesByName("first-contentful-paint")[0];
    return { fcp: fcp?.startTime ?? null, lcp: window.__m?.lcp ?? null, tbt: window.__m?.tbt ?? 0,
      dcl: nav?.domContentLoadedEventEnd ?? null, load: nav?.loadEventEnd ?? null };
  }).catch(() => ({}));
  const origin = new URL(url).hostname;
  const thirdParty = [...hosts].filter((h) => !h.endsWith(origin.replace(/^www\./, ""))).length;
  await ctx.close();
  return { ...m, wall: Date.now() - t0, bytes, jsBytes, requests: count, thirdPartyHosts: thirdParty, error };
}

const browser = await chromium.launch();
const rows = [];
for (const t of TARGETS) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(await measure(browser, t.url));
  const ok = runs.filter((r) => !r.error);
  const pick = (k) => median(ok.map((r) => r[k]).filter((v) => v != null));
  const row = {
    name: t.name, url: t.url, runs: ok.length,
    kbTransferred: ok.length ? +(pick("bytes") / 1024).toFixed(1) : null,
    kbJs: ok.length ? +(pick("jsBytes") / 1024).toFixed(1) : null,
    requests: pick("requests"), thirdPartyHosts: pick("thirdPartyHosts"),
    fcpMs: pick("fcp") && Math.round(pick("fcp")), lcpMs: pick("lcp") && Math.round(pick("lcp")),
    tbtMs: Math.round(pick("tbt") ?? 0), loadMs: pick("load") && Math.round(pick("load")),
    error: ok.length ? null : runs[0]?.error,
  };
  rows.push(row);
  console.log(JSON.stringify(row));
}
await browser.close();

mkdirSync("benchmarks/results", { recursive: true });
const out = { date: new Date().toISOString(), profile: PROFILE, runs: RUNS, rows };
writeFileSync(`benchmarks/results/web-${PROFILE}.json`, JSON.stringify(out, null, 2));

const pad = (s, n) => String(s ?? "–").padEnd(n);
console.log(`\n${PROFILE} profile, median of ${RUNS} cold loads\n`);
console.log(pad("Site", 26) + pad("KB", 9) + pad("JS KB", 9) + pad("Req", 6) + pad("3rd", 5) + pad("FCP", 7) + pad("LCP", 7) + pad("TBT", 7));
for (const r of rows) console.log(pad(r.name, 26) + pad(r.kbTransferred, 9) + pad(r.kbJs, 9) + pad(r.requests, 6) + pad(r.thirdPartyHosts, 5) + pad(r.fcpMs, 7) + pad(r.lcpMs, 7) + pad(r.tbtMs, 7) + (r.error ? ` ERROR ${r.error}` : ""));
