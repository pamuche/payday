import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Chart of accounts (B2, A11): add an account, book on it, then only renaming is possible;
// an account with a system role can't be deactivated.
test("chart: add an account, use it in a booking, rename it; role accounts stay active", async ({ page }) => {
  await createCompany(page, "Konten GmbH");
  await page.goto("/settings");
  await page.getByTestId("open-chart").click();
  await expect(page.getByTestId("chart-row-100")).toBeVisible();

  await page.getByTestId("chart-add").click();
  await page.getByTestId("acc-number").fill("53");
  await page.getByTestId("acc-name").fill("Werbung");
  await page.getByTestId("acc-check").click();
  await expect(page.getByTestId("account-form")).toContainText("3 Stellen");
  await page.getByTestId("acc-number").fill("532");
  await page.getByTestId("acc-position").selectOption("guv.6");
  await page.getByTestId("acc-check").click();
  await expect(page.getByTestId("account-changes")).toContainText("Werbung");
  await page.getByTestId("acc-save").click();
  await expect(page.getByTestId("chart-saved")).toContainText("532");
  await expect(page.getByTestId("chart-row-532")).toContainText("Werbung");

  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill("2026-01-15");
  await page.getByTestId("book-amount").fill("80,00");
  await page.getByTestId("book-counter").fill("werb");
  await page.getByRole("option", { name: /532\s*Werbung/ }).click();
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toContainText("2026/1");

  await page.goto("/chart");
  await expect(page.getByTestId("chart-row-532")).toContainText("bebucht");
  await page.getByTestId("chart-edit-532").click();
  await expect(page.getByTestId("acc-type")).toBeDisabled();
  await expect(page.getByTestId("acc-active")).toBeDisabled();
  await page.getByTestId("acc-name").fill("Werbekosten");
  await page.getByTestId("acc-check").click();
  await page.getByTestId("acc-save").click();
  await expect(page.getByTestId("chart-row-532")).toContainText("Werbekosten");

  await page.getByTestId("chart-search").fill("210");
  await page.getByTestId("chart-edit-210").click();
  await page.getByTestId("acc-active").uncheck();
  await page.getByTestId("acc-check").click();
  await expect(page.getByTestId("account-form")).toContainText("muss aktiv bleiben");
  await expect(page.getByTestId("acc-save")).toHaveCount(0);
});
