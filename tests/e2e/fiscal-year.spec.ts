import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// The fiscal year pill in the top bar: one choice for Journal, SuSa and Kontoblatt, remembered.
test("fiscal year pill: dropdown switches the year for journal and SuSa, remembered after reload", async ({ page }) => {
  await createCompany(page, "Jahr GmbH");
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill("2026-01-15");
  await page.getByTestId("book-amount").fill("10,00");
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toContainText("2026/1");

  await page.getByRole("link", { name: "Journal" }).click();
  const pill = page.getByTestId("fy-pill");
  await expect(pill).toContainText("GJ 2026");
  await expect(page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']")).toHaveCount(1);

  await pill.click();
  await expect(page.getByTestId("fy-list")).toBeVisible();
  await expect(page.getByTestId("fy-option-2027")).toBeVisible();
  await page.getByTestId("fy-option-2027").click();
  await expect(page.getByTestId("fy-list")).toHaveCount(0);
  await expect(pill).toContainText("GJ 2027");
  await expect(page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']")).toHaveCount(0);

  await page.getByRole("link", { name: "SuSa" }).click();
  await expect(page.getByTestId("susa-590")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("fy-pill")).toContainText("GJ 2027");

  await page.getByTestId("fy-pill").click();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("fy-list")).toHaveCount(0);
  await page.getByTestId("fy-pill").click();
  await page.getByTestId("fy-option-2026").click();
  await expect(page.getByTestId("susa-590")).toContainText("10,00");
});

test("'Alle Jahre': journal, SuSa and Kontoblatt without a time limit", async ({ page }) => {
  await createCompany(page, "Alle Jahre GmbH");
  for (const date of ["2026-01-15", "2027-02-01"]) {
    await page.getByRole("link", { name: "Buchen" }).click();
    await page.getByTestId("direction-out").click();
    await page.getByTestId("book-date").fill(date);
    await page.getByTestId("book-amount").fill("10,00");
    await page.getByTestId("book-counter").fill("zins");
    await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
    await page.getByTestId("book-post").click();
    await expect(page.getByTestId("book-done")).toBeVisible();
  }
  await page.getByTestId("fy-pill").click();
  await page.getByTestId("fy-option-all").click();
  await expect(page.getByTestId("fy-pill")).toContainText("Alle Jahre");

  await page.getByRole("link", { name: "Journal" }).click();
  await expect(page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']")).toHaveCount(2);

  await page.getByRole("link", { name: "SuSa" }).click();
  await expect(page.getByTestId("period")).toHaveValue("year");
  await expect(page.getByTestId("susa-590").locator("td").nth(3)).toHaveText("20,00"); // both years
  await page.getByTestId("period").selectOption({ label: "GJ 2027" });
  await expect(page.getByTestId("susa-590").locator("td").nth(3)).toHaveText("10,00");

  await page.reload();
  await expect(page.getByTestId("fy-pill")).toContainText("Alle Jahre");
  await page.getByTestId("fy-pill").click();
  await page.getByTestId("fy-option-2026").click();
  await expect(page.getByTestId("fy-pill")).toContainText("GJ 2026");
});
