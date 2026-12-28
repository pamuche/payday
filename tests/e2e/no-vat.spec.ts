import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// C17: a company without VAT sees no tax fields, columns or screens anywhere.
test("company without VAT: no tax field, column or screen anywhere", async ({ page }) => {
  await createCompany(page, "Ohne Steuer GmbH", { vat: false });
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill("2026-01-15");
  await page.getByTestId("book-amount").fill("500,00");
  await page.getByTestId("book-counter").fill("500");
  const option = page.getByRole("option", { name: /500\s*Wareneinkauf/ });
  await expect(option).not.toContainText("VSt19"); // automatic tax code of the account not shown
  await option.click();
  await expect(page.getByTestId("book-tax")).toHaveCount(0);
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toContainText("2026/1");
  // a second booking, so the journal can tick two for batch editing
  await page.reload();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill("2026-01-16");
  await page.getByTestId("book-amount").fill("50,00");
  await page.getByTestId("book-counter").fill("500");
  await page.getByRole("option", { name: /500\s*Wareneinkauf/ }).click();
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toContainText("2026/2");

  await page.getByTestId("mode-expert").click();
  await expect(page.getByTestId("row-0-tax")).toHaveCount(0);
  await page.getByTestId("mode-simple").click();

  await page.getByRole("link", { name: "Journal" }).click();
  const head = page.getByTestId("journal-table").locator("thead");
  await expect(head).toContainText("Betrag");
  await expect(head).not.toContainText("Steuer");
  await page.getByTestId("journal-columns").click();
  await expect(page.getByText("Steuerbetrag")).toHaveCount(0);
  // one ticked booking shows no batch bar; it appears from two
  const boxes = page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-'] input[type=checkbox]");
  await boxes.first().check();
  await expect(page.getByTestId("batch-bar")).toHaveCount(0);
  await boxes.nth(1).check();
  await page.getByTestId("batch-open").click();
  await expect(page.getByTestId("batch-editor")).toBeVisible();
  await expect(page.getByTestId("batch-tax-on")).toHaveCount(0);

  await page.goto("/accounts?account=500&from=2026-01-01&to=2026-12-31");
  await expect(page.getByTestId("ledger-table").locator("thead")).toContainText("Saldo");
  await expect(page.getByTestId("ledger-table").locator("thead")).not.toContainText("Steuer");

  await page.goto("/settings");
  await expect(page.getByTestId("settings-nav-taxCodes")).toHaveCount(0);
  await page.getByTestId("settings-nav-chart").click();
  await expect(page.getByTestId("chart-table").locator("thead")).toContainText("Bilanz/GuV");
  await expect(page.getByTestId("chart-table").locator("thead")).not.toContainText("Steuer");
  await page.getByTestId("chart-edit-500").click();
  await expect(page.getByTestId("acc-name")).toBeVisible();
  await expect(page.getByTestId("acc-tax")).toHaveCount(0);
  await page.goto("/tax-codes");
  await expect(page.getByTestId("tax-codes-no-vat")).toBeVisible();
});
