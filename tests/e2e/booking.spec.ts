import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Booking dialog, simple mode (C1): search the counter-account, see the VAT split, post.
test("simple booking: 119 € expense with VSt19 is previewed and posted as no. 1", async ({ page }) => {
  await createCompany(page);
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill("2026-01-15");
  await page.getByTestId("book-amount").fill("119,00");
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-tax").selectOption("VSt19");
  await page.getByTestId("book-text").fill("Kontoführung");

  const preview = page.getByTestId("book-preview");
  await expect(preview).toContainText("100,00");
  await expect(preview).toContainText("19,00");
  await expect(preview).toContainText("119,00");
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toContainText("2026/1");
  await expect(page.getByTestId("book-amount")).toHaveValue(""); // ready for the next booking
});

test("an amount that is not a number is reported and cannot be posted", async ({ page }) => {
  await createCompany(page);
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("book-amount").fill("12,3,4");
  await expect(page.getByText("Bitte einen Betrag größer 0")).toBeVisible();
  await expect(page.getByTestId("book-post")).toBeDisabled();
});
