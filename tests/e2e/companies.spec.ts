import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { createCompany, openSettings } from "./helpers.js";

// Settings › Firmen (PLAN A3b) and the logo under Settings › Firma (A3c), shown in the menu.
const logo = (f: string) => fileURLToPath(new URL(`../fixtures/logos/${f}`, import.meta.url));

test("a logo is uploaded, shown in the menu, and removed", async ({ page }) => {
  await createCompany(page, "Logo GmbH");
  await openSettings(page, "company");
  const row = page.getByTestId("logo-panel");
  await row.getByTestId("logo-file").setInputFiles(logo("logo.png"));
  await expect(row.locator("img")).toBeVisible();
  await expect(page.locator("aside img")).toBeVisible(); // menu
  await row.getByTestId("remove-logo").click();
  await expect(row.locator("img")).toHaveCount(0);
});

test("an SVG logo is refused", async ({ page }) => {
  await createCompany(page, "Svg GmbH");
  await openSettings(page, "company");
  const row = page.getByTestId("logo-panel");
  await row.getByTestId("logo-file").setInputFiles(logo("logo.svg"));
  await expect(page.locator("main").getByRole("alert")).toContainText("PNG");
  await expect(row.locator("img")).toHaveCount(0);
});

test("company logo top left: a click opens the other ticked companies; choosing one switches", async ({ page }) => {
  const first = await createCompany(page, "Erste GmbH");
  const second = await createCompany(page, "Zweite GmbH"); // the new one is in use
  const third = await createCompany(page, "Dritte GmbH");
  await expect(page.getByTestId("current-company")).toHaveText(third);
  await expect(page.locator("aside select")).toHaveCount(0); // no dropdown in the menu

  await page.getByTestId("company-logo").click();
  await expect(page.getByTestId("company-list")).toContainText(first);
  await expect(page.getByTestId(`switch-${third}`)).toHaveCount(0); // the one in use isn't offered
  await page.getByTestId(`switch-${first}`).click();
  await expect(page.getByTestId("company-list")).toHaveCount(0);
  await expect(page.getByTestId("current-company")).toHaveText(first);

  await page.goto("/settings");
  await page.getByTestId(`company-row-${second}`).getByTestId("show-in-menu").uncheck();
  await page.getByTestId("company-logo").click();
  await expect(page.getByTestId("company-list")).toBeVisible();
  await expect(page.getByTestId(`switch-${second}`)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(`company-row-${first}`).getByTestId("show-in-menu")).toBeDisabled(); // in use
  await page.getByTestId(`company-row-${third}`).getByTestId("configure").click();
  await expect(page.getByTestId("current-company")).toHaveText(third);
  await page.reload();
  await expect(page.getByTestId("current-company")).toHaveText(third); // remembered
  await page.getByTestId("company-logo").click();
  await expect(page.getByTestId(`switch-${second}`)).toHaveCount(0);
});
