import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Dates and core error messages in the app language (M2.5): German dates TT.MM.JJJJ,
// ISO still accepted. (German core error texts with German dates: chart.spec.ts, tax-codes.spec.ts.)
test("date field in the app language: TT.MM.JJJJ in German, ISO in English", async ({ page }) => {
  await createCompany(page);
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  const date = page.getByTestId("book-date");

  await date.fill("3.2.26");
  await date.blur();
  await expect(date).toHaveValue("03.02.2026");
  await date.fill("2026-01-15"); // ISO is accepted too
  await date.blur();
  await expect(date).toHaveValue("15.01.2026");
  await date.fill("31.02.2026");
  await expect(date).toHaveAttribute("aria-invalid", "true");

  // posting stores the ISO date
  await date.fill("15.01.2026");
  await page.getByTestId("book-amount").fill("10,00");
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-text").fill("Datumstest");
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toContainText("2026/1");

  // switch to English: the same field shows ISO, the issue English
  await page.goto("/settings");
  await page.getByTestId("language").selectOption("en");
  await page.goto("/book");
  await page.getByTestId("book-date").fill("15.12.2025");
  await page.getByTestId("book-date").blur();
  await expect(page.getByTestId("book-date")).toHaveValue("2025-12-15");
  await page.goto("/settings");
  await page.getByTestId("language").selectOption("de");
});
