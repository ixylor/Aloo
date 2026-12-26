import { defineConfig, devices } from "@playwright/test";

// PW_PORT lets two checkouts run their browser tests side by side.
const port = Number(process.env.PW_PORT ?? 4322);
export const origin = `http://localhost:${port}`;

export default defineConfig({
  testDir: "tests/browser",
  timeout: 30000,
  use: { baseURL: origin },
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
      reuseExistingServer: !process.env.CI,
      timeout: 120000,
      env: { WRANGLER_SEND_METRICS: "false" },
    },
  ],
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});
