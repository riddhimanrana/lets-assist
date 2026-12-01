import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import isolated from "./playwright.csf.config";
import { CSF_ISOLATED_APP_PORT } from "./scripts/local-dev/dv-local-env.mjs";

if (process.env.ATTENDANCE_HOSTED_DEVELOPMENT !== undefined)
  throw new Error("Platform browser tests require the local isolated stack.");

// Reuse the validated local fixtures and the owned server lifecycle.
const webServer = isolated.webServer;
if (!webServer || Array.isArray(webServer))
  throw new Error("Expected a single isolated platform server.");

process.env.PLAYWRIGHT_NO_COPY_PROMPT = "1";

export default defineConfig({
  ...isolated,
  testDir: "./tests/e2e",
  outputDir: path.join(
    ".artifacts",
    "platform-e2e",
    process.env.CSF_E2E_RUN_ID ?? "local",
  ),
  reporter: "list",
  // Attendance and account tests enter run-scoped credentials.
  use: {
    ...isolated.use,
    ...devices["Desktop Chrome"],
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  projects: [
    {
      name: "platform",
      // The legacy club suite imports paper attendance through this wrapper.
      testIgnore: "**/csf/platform-attendance.spec.ts",
      testMatch: [
        "**/landing/*.spec.ts",
        "**/csf/{platform-*,account-*,project-*,personal-calendar-*,home-width,settings-login-return,signup-email-pkce-roundtrip}.spec.ts",
      ],
    },
    {
      name: "platform-accessibility",
      testMatch: "**/csf/accessibility.spec.ts",
      grep: /@platform\b/u,
    },
    {
      name: "paper-attendance",
      testMatch: "**/attendance/*.spec.ts",
      timeout: 360_000,
      retries: 0,
      expect: { timeout: 20_000 },
      use: {
        baseURL: `http://localhost:${CSF_ISOLATED_APP_PORT}`,
        navigationTimeout: 120_000,
        actionTimeout: 20_000,
      },
    },
  ],
  webServer: {
    ...webServer,
    command:
      "node scripts/local-dev/bootstrap-dvhs-csf-dev.mjs --platform-only",
  },
});
