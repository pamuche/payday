import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Tax codes (A11): after a posting, rates in force until then are locked; a new rate from a
// later date is previewed, saved and used by the booking dialog.
test("tax codes: locked rates after posting, new rate from a later date is used", async ({ page }) => {
  await createCompany(page, "Satz GmbH");
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill("2026-03-01");
  await page.getByTestId("book-amount").fill("119,00");
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toContainText("2026/1");

  await page.goto("/settings");
  await page.getByTestId("open-tax-codes").click();
  await page.getByTestId("tax-edit-VSt19").click();
  await expect(page.getByTestId("rate-0-rate")).toBeDisabled();
  await page.getByTestId("rate-add").click();
  const last = page.getByTestId("rate-editor").locator("[data-testid^=rate-][data-testid$=-from]").last();
  await last.fill("2026-02-01");
  await page.getByTestId("rate-editor").getByLabel("Satz %").last().fill("21");
  await page.getByTestId("rate-check").click();
  await expect(page.getByTestId("rate-editor")).toContainText("01.03.2026");
  await last.fill("2027-01-01");
  await page.getByTestId("rate-check").click();
  await expect(page.getByTestId("rate-changes")).toContainText("2027-01-01");
  await page.getByTestId("rate-save").click();
  await expect(page.getByTestId("tax-saved")).toContainText("VSt19");
  await expect(page.getByTestId("tax-VSt19")).toContainText("ab 2027-01-01: 21 %");

  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill("2027-02-01");
  await page.getByTestId("book-amount").fill("121,00");
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-tax").selectOption("VSt19");
  await expect(page.getByTestId("book-preview")).toContainText("21,00");
});
