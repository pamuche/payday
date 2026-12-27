import { expect, test, type Page } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Bank file import (D6, D7, D7a, D7b) with the fixture statements.
const file = (path: string) => `tests/fixtures/bank/${path}`;

async function companyWithBank(page: Page, prefix: string) {
  const name = await createCompany(page, prefix);
  await page.getByRole("link", { name: "Bank", exact: true }).click();
  await expect(page.getByTestId("bank-none")).toBeVisible();
  await page.getByRole("link", { name: "Bankkonto einrichten" }).click();
  await page.getByTestId("bank-add").click();
  await page.getByTestId("bank-0-id").fill("gls-main");
  await page.getByTestId("bank-0-bank").fill("gls");
  await page.getByTestId("bank-0-account").fill("100");
  await page.getByTestId("bank-0-iban").fill("DE89370400440532013000"); // public example IBAN
  await page.getByTestId("settings-check").click();
  await page.getByTestId("settings-save").click();
  await expect(page.getByTestId("settings-saved")).toBeVisible();
  await page.getByRole("link", { name: "Bank", exact: true }).click();
  return name;
}
async function importFile(page: Page, path: string) {
  await page.getByTestId("bank-file").setInputFiles(file(path));
  await expect(page.getByTestId("bank-preview")).toBeVisible();
  await page.getByTestId("bank-save").click();
  await expect(page.getByTestId("bank-message")).toBeVisible();
}

test("import: preview, save, same file again, overlap, search, undo", async ({ page }) => {
  await companyWithBank(page, "Bankimport GmbH");
  await expect(page.getByTestId("bank-empty")).toBeVisible();
  await page.getByTestId("bank-file").setInputFiles(file("camt053/gls-2026-01.xml"));
  await expect(page.getByTestId("bank-count-new")).toHaveText("8");
  await expect(page.getByTestId("bank-preview")).toContainText("11.638,60");
  await expect(page.getByTestId("bank-preview")).toContainText("01.01.2026 – 31.01.2026");
  await expect(page.getByTestId("bank-empty")).toBeVisible(); // nothing stored yet
  await page.getByTestId("bank-save").click();
  await expect(page.getByTestId("bank-message")).toContainText("8 neu");
  await expect(page.getByTestId("bank-table").locator("tbody tr")).toHaveCount(8);

  await importFile(page, "camt053/gls-2026-01.xml");
  await expect(page.getByTestId("bank-message")).toContainText("0 neu, 8 schon vorhanden");
  await page.getByTestId("bank-file").setInputFiles(file("camt053/gls-2026-01-20-overlap.xml"));
  await expect(page.getByTestId("bank-warnings")).toContainText("20.01.2026 bis 31.01.2026 wurde schon einmal importiert");
  await page.getByTestId("bank-save").click();
  await expect(page.getByTestId("bank-table").locator("tbody tr")).toHaveCount(10);

  await page.getByTestId("bank-search").fill("miete 1.190,00");
  await expect(page.getByTestId("bank-table").locator("tbody tr")).toHaveCount(2);
  await page.getByTestId("bank-search").fill("");
  await page.getByTestId("bank-undo").first().click();
  await page.getByTestId("bank-undo-confirm").click();
  await expect(page.getByTestId("bank-message")).toContainText("entfernte Umsätze: 2");
  await expect(page.getByTestId("bank-table").locator("tbody tr")).toHaveCount(8);
});

test("possible duplicate from another format is decided by the user; wrong files are explained", async ({ page }) => {
  await companyWithBank(page, "Bankduplikat GmbH");
  await importFile(page, "camt053/gls-2026-01.xml");
  await importFile(page, "csv/gls/gls-2026-01.csv");
  await expect(page.getByTestId("bank-uncertain")).toContainText("Mögliche Duplikate: 1");
  await page.getByTestId("bank-filter-uncertain").click();
  await expect(page.getByTestId("bank-table")).toContainText("ähnlich: 08.01.2026 Telefon Muster GmbH");
  await page.getByTestId("bank-decide-duplicate").click();
  await expect(page.getByTestId("bank-uncertain")).toHaveCount(0);
  await page.getByTestId("bank-filter-all").click();
  await expect(page.getByTestId("bank-table").locator("tbody tr")).toHaveCount(8);

  await page.getByTestId("bank-file").setInputFiles(file("csv/dkb/dkb-2026-01.csv"));
  await expect(page.getByTestId("bank-error")).toContainText("Für die IBAN DE02120300000000202051 ist kein Bankkonto eingerichtet");
  await expect(page.getByTestId("bank-save")).toHaveCount(0);
});
