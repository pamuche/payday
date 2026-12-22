import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { createCompany } from "./helpers.js";

// Settings › Firmen (PLAN A3b, A3c): logo and which companies the menu offers.
const logo = (f: string) => fileURLToPath(new URL(`../fixtures/logos/${f}`, import.meta.url));

test("a logo is uploaded, shown in the menu, and removed", async ({ page }) => {
  const name = await createCompany(page, "Logo GmbH");
  await page.getByTestId("manage-companies").click();
  const row = page.getByTestId(`company-row-${name}`);
  await row.getByTestId("logo-file").setInputFiles(logo("logo.png"));
  await expect(row.locator("img")).toBeVisible();
  await expect(page.locator("aside img")).toBeVisible(); // menu
  await row.getByTestId("remove-logo").click();
  await expect(row.locator("img")).toHaveCount(0);
});

test("an SVG logo is refused", async ({ page }) => {
  const name = await createCompany(page, "Svg GmbH");
  await page.getByTestId("manage-companies").click();
  const row = page.getByTestId(`company-row-${name}`);
  await row.getByTestId("logo-file").setInputFiles(logo("logo.svg"));
  await expect(row.getByRole("alert")).toContainText("PNG");
  await expect(row.locator("img")).toHaveCount(0);
});

test("a company can be hidden from the menu, but not the one in use", async ({ page }) => {
  const first = await createCompany(page, "Erste GmbH");
  const second = await createCompany(page, "Zweite GmbH"); // now selected
  await page.getByTestId("manage-companies").click();
  const switcher = page.getByTestId("company-switcher");
  await expect(switcher.locator("option", { hasText: first })).toHaveCount(1);
  await page.getByTestId(`company-row-${first}`).getByTestId("show-in-menu").uncheck();
  await expect(switcher.locator("option", { hasText: first })).toHaveCount(0);
  await expect(page.getByTestId(`company-row-${second}`).getByTestId("show-in-menu")).toBeDisabled();
  await page.reload();
  await expect(switcher.locator("option", { hasText: first })).toHaveCount(0); // remembered
});
