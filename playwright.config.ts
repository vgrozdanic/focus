import { defineConfig } from "@playwright/test";

// UI tests against the fake backend in e2e/mock-server.ts (no gh, no Claude). Screenshots of every key state land in
// e2e/screenshots/ for a human (or agent) to look at after each run.
const MOCK_PORT = 4850;
const WEB_PORT = 5175;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1, // one shared fake backend
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "e2e/report" }]],
  outputDir: "e2e/results",
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    ...(process.env.CI ? {} : { channel: "chrome" as const }), // use installed Chrome locally, Playwright Chromium in CI
    viewport: { width: 1600, height: 1000 },
    colorScheme: "dark",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: `pnpm exec tsx e2e/mock-server.ts`,
      url: `http://127.0.0.1:${MOCK_PORT}/api/status`,
      env: { MOCK_PORT: String(MOCK_PORT) },
      reuseExistingServer: false,
    },
    {
      command: `pnpm exec vite`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { FOCUS_PORT: String(MOCK_PORT), FOCUS_WEB_PORT: String(WEB_PORT) },
      reuseExistingServer: false,
    },
  ],
});
