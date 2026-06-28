import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const sessionRequests = [];
const pageErrors = [];
const consoleErrors = [];

const launchOptions = { headless: true };
if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE) {
  launchOptions.executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
}

const browser = await chromium.launch(launchOptions);
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

  page.on("request", (request) => {
    if (request.url().includes("/api/session")) sessionRequests.push(request.url());
  });
  page.on("pageerror", (error) => {
    pageErrors.push(String(error && error.message ? error.message : error));
  });
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("favicon.svg")) {
      consoleErrors.push(message.text());
    }
  });

  await page.goto("http://127.0.0.1:8020/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#useExampleDataset", { state: "visible", timeout: 15000 });
  await page.waitForLoadState("networkidle", { timeout: 30000 });

  const title = await page.locator("h1").innerText({ timeout: 5000 });
  assert.match(title, /Visualization Autocomplete/);

  await page.locator("#useExampleDataset").click();
  await page.waitForSelector(".example-dataset-item", { state: "visible", timeout: 15000 });
  assert.ok(await page.locator(".example-dataset-item").count() > 0);

  await page.locator("#exampleDatasetConfirm").click();
  await page.waitForTimeout(2000);

  assert.deepEqual(sessionRequests, [], `Unexpected /api/session network requests: ${sessionRequests.join(", ")}`);
  assert.deepEqual(pageErrors, [], `Page errors: ${pageErrors.join("\n")}`);
  assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join("\n")}`);
} finally {
  await browser.close();
}
