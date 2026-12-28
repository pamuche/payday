import { expect, test } from "@playwright/test";
import { createCompany, openSettings } from "./helpers.js";

test("app loads and shows the server version", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("PayDay");
  await expect(page.getByTestId("server-status")).toContainText(/verbunden|connected/);
});

test("language switch in the settings changes the texts and is remembered", async ({ page }) => {
  await createCompany(page, "Zunge GmbH");
  await openSettings(page, "appearance");
  await page.getByTestId("language").selectOption("en");
  await expect(page.getByRole("link", { name: "Book", exact: true })).toBeVisible();
  await expect(page.getByTestId("language")).toHaveValue("en");
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(page.getByRole("link", { name: "Book", exact: true })).toBeVisible();
});

test("menu navigates between the screens", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /Journal/ }).click();
  await expect(page).toHaveURL(/\/journal$/);
  await expect(page.getByRole("link", { name: /Journal/ })).toHaveAttribute("aria-current", "page");
});

test("colours and dark mode belong to the company: remembered, and different in another one", async ({ page }) => {
  const html = page.locator("html");
  const first = await createCompany(page, "Zblau GmbH");
  await openSettings(page, "appearance");
  await page.getByTestId("palette-ozean").click();
  await page.getByTestId("mode").selectOption("dark");
  await expect(html).toHaveAttribute("data-palette", "ozean");
  await expect(html).toHaveClass(/dark/);
  await page.waitForLoadState("networkidle");
  await page.reload();
  await expect(page.getByTestId("palette-ozean")).toHaveAttribute("aria-checked", "true");
  await expect(html).toHaveClass(/dark/);

  await createCompany(page, "Zwarm GmbH");
  await expect(html).toHaveAttribute("data-palette", "warm");
  await expect(html).not.toHaveClass(/dark/);
  await page.getByTestId("company-logo").click();
  await page.getByTestId(`switch-${first}`).click();
  await expect(html).toHaveAttribute("data-palette", "ozean");
  await expect(html).toHaveClass(/dark/);

  // part of the configuration file
  await openSettings(page, "transfer");
  await page.getByTestId("file-show").click();
  await expect(page.getByTestId("file-text")).toContainText("palette: ozean");
});
