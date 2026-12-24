import { defineConfig, devices } from "@playwright/test";
import { CONTRACT } from "./e2e/stellar";

const env = { NEXT_DIST: ".next-e2e", NEXT_PUBLIC_CONTRACT_ID: CONTRACT, NEXT_PUBLIC_EXAMPLE_GRANT: "1" };
const small = { width: 360, height: 740 };

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  use: { baseURL: "http://localhost:3100", trace: "retain-on-failure", timezoneId: "Africa/Lagos", locale: "en-GB" },
  projects: [
    { name: "chrome", use: { ...devices["Desktop Chrome"] } },
    { name: "chrome-360", use: { ...devices["Pixel 7"], viewport: small } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "firefox-360", use: { ...devices["Desktop Firefox"], viewport: small } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "webkit-360", use: { ...devices["iPhone 13"], viewport: small } },
  ],
  webServer: {
    command: "npx next build && npx next start -p 3100",
    url: "http://localhost:3100",
    env,
    timeout: 180_000,
    reuseExistingServer: !process.env.CI,
  },
});
