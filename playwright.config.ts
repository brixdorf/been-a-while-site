import { defineConfig, devices } from "@playwright/test";

// The tests run against the built site served by Caddy with the same Caddyfile as the live site.
export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: true,
  fullyParallel: true,
  use: { baseURL: "http://localhost:4174" },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "firefox", use: devices["Desktop Firefox"] },
    { name: "webkit", use: devices["Desktop Safari"] },
    { name: "phone", use: devices["Pixel 7"] },
  ],
  webServer: {
    command: ".tools/caddy run --config Caddyfile --adapter caddyfile",
    env: { SITE_ROOT: "dist", PORT: "4174" },
    url: "http://localhost:4174/health",
    reuseExistingServer: false,
    // Caddy logs every request; only a failed start matters, and that fails the run anyway.
    stderr: "ignore",
  },
});
