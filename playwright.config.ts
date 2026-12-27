import { defineConfig, devices } from "@playwright/test";

// PW_PORT lets two checkouts run their browser tests side by side.
const port = Number(process.env.PW_PORT ?? 4322);
export const origin = `http://localhost:${port}`;

export default defineConfig({
  testDir: "tests/browser",
  timeout: 30000,
  use: { baseURL: origin, screenshot: "only-on-failure", trace: "retain-on-failure" },
  webServer: [
    {
      command: `pnpm --filter @alloo/web preview --port ${port}`,
      url: origin,
      reuseExistingServer: !process.env.PW_PORT,
      timeout: 60000,
    },
    {
      // The pairing server for Send files, run locally (no account needed). Pages opened from
      // localhost use it; see apps/web/src/lib/send-files.ts.
      command: "pnpm signal:dev",
      url: "http://127.0.0.1:8789/health",
      // Never borrow another run's pairing server: when that run ends it stops the server and
      // this run's Send files tests fail half-way. If the port is busy, fail at once instead.
      reuseExistingServer: false,
      timeout: 120000,
      env: { WRANGLER_SEND_METRICS: "false" },
    },
  ],
  // Test browsers only: don't hide local addresses behind .local names, which resolve unreliably in
  // CI containers and made Send files pairing flaky there. The site itself is unaffected.
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], launchOptions: { args: ["--disable-features=WebRtcHideLocalIpsWithMdns"] } } },
    { name: "mobile", use: { ...devices["Pixel 7"], launchOptions: { args: ["--disable-features=WebRtcHideLocalIpsWithMdns"] } } },
  ],
});
