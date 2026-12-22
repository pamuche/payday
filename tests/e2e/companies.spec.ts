import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { createCompany } from "./helpers.js";

// Settings › Firmen (PLAN A3b, A3c): logo and the company in use, shown in the menu.
const logo = (f: string) => fileURLToPath(new URL(`../fixtures/logos/${f}`, import.meta.url));

test("a logo is uploaded, shown in the menu, and removed", async ({ page }) => {
  const name = await createCompany(page, "Logo GmbH");
  await page.goto("/settings");
  const row = page.getByTestId(`company-row-${name}`);
  await row.getByTestId("logo-file").setInputFiles(logo("logo.png"));
  await expect(row.locator("img")).toBeVisible();
  await expect(page.locator("aside img")).toBeVisible(); // menu
  await row.getByTestId("remove-logo").click();
  await expect(row.locator("img")).toHaveCount(0);
});

test("an SVG logo is refused", async ({ page }) => {
  const name = await createCompany(page, "Svg GmbH");
  await page.goto("/settings");
  const row = page.getByTestId(`company-row-${name}`);
  await row.getByTestId("logo-file").setInputFiles(logo("logo.svg"));
  await expect(row.getByRole("alert")).toContainText("PNG");
  await expect(row.locator("img")).toHaveCount(0);
});

test("the company in use is chosen in the settings and shown in the menu", async ({ page }) => {
  const first = await createCompany(page, "Erste GmbH");
  const second = await createCompany(page, "Zweite GmbH"); // the new one is selected
  await expect(page.getByTestId("current-company")).toHaveText(second);
  await expect(page.locator("aside select")).toHaveCount(0); // no dropdown in the menu
  await expect(page.locator("aside a[href*='settings']")).toHaveCount(1); // only the menu item itself
  await page.goto("/settings");
  await page.getByTestId(`company-row-${first}`).getByTestId("use-company").check();
  await expect(page.getByTestId("current-company")).toHaveText(first);
  await page.reload();
  await expect(page.getByTestId("current-company")).toHaveText(first); // remembered
});
