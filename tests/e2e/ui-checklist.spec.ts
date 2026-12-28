import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { createCompany, openSettings } from "./helpers.js";

// The UI checklist (docs/UI.md) on every screen: German texts only (no translation keys, no
// "undefined"/"NaN"), a heading, keyboard focus reachable, no horizontal scrolling of the page in a
// narrow window, and the same in dark mode.

const de = JSON.parse(readFileSync(new URL("../../packages/ui/src/locales/de.json", import.meta.url), "utf8")) as Record<string, unknown>;
const keyPattern = new RegExp(`\\b(${Object.keys(de).join("|")})\\.(?!yaml)[a-zA-Z_]+\\b`);

const SCREENS = [
  "/",
  "/book",
  "/bank",
  "/documents",
  "/journal",
  "/accounts?account=590",
  "/trial-balance",
  "/partners",
  "/chart",
  "/tax-codes",
  "/settings",
  ...["company", "appearance", "books", "vat", "banks", "modules", "categories", "transfer"].map((s) => `/settings?section=${s}`),
  "/setup",
];

async function check(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("main h2, main h1").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  const text = await page.locator("body").innerText();
  expect(text, `${path}: translation key on screen`).not.toMatch(keyPattern);
  expect(text, `${path}: undefined/NaN on screen`).not.toMatch(/\bundefined\b|\bNaN\b/);
  // no page-wide horizontal scrolling (wide tables scroll inside their own box)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${path}: page scrolls sideways`).toBeLessThanOrEqual(1);
  // keyboard: Tab reaches a control
  await page.locator("body").press("Tab");
  expect(await page.evaluate(() => document.activeElement !== document.body), `${path}: Tab reaches nothing`).toBe(true);
}

test("every screen passes the UI checklist, light and dark, in a narrow window", async ({ page }) => {
  test.setTimeout(120_000);
  await createCompany(page, "Checkliste GmbH");
  await page.setViewportSize({ width: 800, height: 700 });
  for (const path of SCREENS) await check(page, path);

  await openSettings(page, "appearance");
  await page.getByTestId("mode").selectOption("dark");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.waitForLoadState("networkidle");
  for (const path of SCREENS) await check(page, path);
});
