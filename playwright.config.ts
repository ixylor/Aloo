import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  timeout: 30000,
  use: { baseURL: "http://localhost:4322" },
  webServer: {
    command: "pnpm --filter @alloo/web preview --port 4322",
    url: "http://localhost:4322",
    reuseExistingServer: true,
    timeout: 60000,
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
});
