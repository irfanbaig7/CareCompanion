import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  workers: 1,
  timeout: 60000,
  expect: { timeout: 15000 },
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:3000",
    channel: process.env.CC_E2E_BROWSER_CHANNEL || undefined,
    actionTimeout: 20000,
    navigationTimeout: 30000,
  },
  webServer: [
    {
      command: "uv run --locked uvicorn app.main:app --host 127.0.0.1 --port 8000",
      cwd: resolve(__dirname, "../api"),
      url: "http://127.0.0.1:8000/health/live",
      timeout: 60000,
    },
    {
      command: "npm run dev",
      cwd: __dirname,
      url: "http://127.0.0.1:3000",
      timeout: 120000,
    },
  ],
});
