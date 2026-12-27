import { expect, test, type Page } from "@playwright/test";
import { createCompany, choose } from "./helpers.js";

// SuSa and Kontoblatt (M2). Also the plan's end-to-end case (PLAN 7.2):
// set up a company, book, and see the result in the SuSa.

async function book(page: Page, o: { date: string; amount: string; text: string; tax?: string; draft?: boolean }) {
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("mode-simple").click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill(o.date);
  await page.getByTestId("book-amount").fill(o.amount);
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  if (o.tax) await page.getByTestId("book-tax").selectOption(o.tax);
  await page.getByTestId("book-text").fill(o.text);
  await expect(page.getByTestId("book-preview")).toContainText(o.amount);
  await page.getByTestId(o.draft ? "book-draft" : "book-post").click();
  // the form is cleared only after a successful save; a message from the previous booking may still be shown
  await expect(page.getByTestId("book-amount")).toHaveValue("");
  await expect(page.getByTestId(o.draft ? "book-draft-done" : "book-done")).toBeVisible();
}

test("setup → bookings → SuSa → Kontoblatt", async ({ page }) => {
  await createCompany(page, "Bericht GmbH");
  await book(page, { date: "2026-01-15", amount: "119,00", text: "Januar", tax: "VSt19" });
  await book(page, { date: "2026-02-03", amount: "50,00", text: "Februar" });

  // whole fiscal year
  await page.getByRole("link", { name: "SuSa" }).click();
  await expect(page.getByTestId("fy-label")).toHaveText("GJ 2026");
  await expect(page.getByTestId("susa-590")).toContainText("150,00");
  await expect(page.getByTestId("susa-590")).toContainText("150,00S");
  await expect(page.getByTestId("susa-120")).toContainText("19,00S");
  await expect(page.getByTestId("susa-100")).toContainText("169,00H");
  const totals = page.getByTestId("susa-totals");
  // Σ Soll = Σ Haben = 100 + 19 + 50; all balances together are 0
  await expect(totals.locator("td")).toHaveText(["Summe", "0,00", "169,00", "169,00", "0,00"]);

  // February only: January is in the opening balance (EB-Wert)
  await page.getByTestId("period").selectOption({ label: "Februar 2026" });
  await expect(page).toHaveURL(/from=2026-02-01/);
  const row = page.getByTestId("susa-590").locator("td");
  await expect(row).toHaveText(["590", "Zinsen", "100,00S", "50,00", "0,00", "150,00S"]);

  // click → Kontoblatt of 590 for the same period
  await page.getByTestId("susa-590").click();
  await expect(page).toHaveURL(/accounts\?account=590/);
  // no opening text; the running balance starts from it (100,00 S + 50,00) and the bold sum line ends there
  await expect(page.getByText("Anfangssaldo")).toHaveCount(0);
  await expect(page.getByTestId("ledger-table").locator("tbody tr")).toHaveCount(1);
  await expect(page.getByTestId("ledger-table").locator('tbody td[data-col="balance"]')).toHaveText("150,00S");
  await expect(page.getByTestId("ledger-sum")).toContainText("Summe");
  await expect(page.getByTestId("ledger-sum").locator('td[data-col="debit"]')).toHaveText("50,00");
  await expect(page.getByTestId("ledger-sum")).toHaveClass(/font-semibold/);
  await expect(page.getByTestId("ledger-closing")).toHaveText("150,00S");

  // whole year: running balance per line
  await page.getByTestId("period").selectOption({ label: "Ganzes Geschäftsjahr" });
  const lines = page.getByTestId("ledger-table").locator("tbody tr");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toContainText("100 Girokonto");
  await expect(lines.nth(0).locator('td[data-col="balance"]')).toHaveText("100,00S");
  await expect(lines.nth(1).locator('td[data-col="balance"]')).toHaveText("150,00S");

  // another account: the small icon in the title opens the picker there
  await expect(page.getByTestId("ledger-title")).toContainText("590");
  await page.getByTestId("ledger-account-change").click();
  await page.getByTestId("ledger-account").fill("giro");
  await page.getByRole("option", { name: /100\s*Girokonto/ }).click();
  await expect(page.getByTestId("ledger-closing")).toHaveText("169,00H");
});

test("an empty period and 'only accounts with a balance'", async ({ page }) => {
  await createCompany(page, "Leer GmbH");
  await page.getByRole("link", { name: "SuSa" }).click();
  await expect(page.getByTestId("susa-table")).toContainText("Keine Buchungen im Zeitraum.");
  await book(page, { date: "2026-03-10", amount: "10,00", text: "März" });
  await page.getByRole("link", { name: "SuSa" }).click();
  await page.getByTestId("period").selectOption({ label: "1. Quartal" });
  await expect(page.getByTestId("susa-590")).toBeVisible();
  await page.getByTestId("period").selectOption({ label: "2. Quartal" });
  // Q2: no movement, but the March booking is in the opening balance
  await expect(page.getByTestId("susa-590").locator("td").nth(2)).toHaveText("10,00S");
  await choose(page, "susa-accounts", "balance");
  await expect(page.getByTestId("susa-590")).toBeVisible();
});
