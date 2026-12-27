import { expect, test, type Page } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Booking dialog, expert mode (C2): Soll/Haben grid with split bookings.
async function pickAccount(page: Page, row: number, search: string, option: RegExp) {
  await page.getByTestId(`row-${row}-account`).fill(search);
  await page.getByRole("option", { name: option }).click();
}

test("split booking: Wareneinkauf (automatic VSt19) + Zinsen against the bank, balanced and posted", async ({ page }) => {
  await createCompany(page);
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("mode-expert").click();
  await page.getByTestId("expert-date").fill("2026-01-20");
  await page.getByTestId("expert-text").fill("Lieferant Müller");

  await pickAccount(page, 0, "500", /500\s*Wareneinkauf normal/);
  await page.getByTestId("row-0-debit").fill("119,00");
  await expect(page.getByTestId("row-0")).toContainText("automatisch: VSt19");
  await pickAccount(page, 1, "zins", /590\s*Zinsen/);
  await page.getByTestId("row-1-debit").fill("5,00");
  await page.getByTestId("expert-add").click();
  await pickAccount(page, 2, "giro", /100\s*Girokonto/);
  await page.getByTestId("row-2-credit").fill("100,00");

  await expect(page.getByTestId("expert-balance")).toHaveText("Differenz 24,00");
  await expect(page.getByTestId("expert-post")).toBeDisabled();
  // Ausgleichen puts the difference in a new row; that row still needs an account.
  await page.getByTestId("expert-balance-btn").click();
  await expect(page.getByTestId("row-3-credit")).toHaveValue("24,00");
  await expect(page.getByTestId("expert-problems")).toContainText("Zeile 4: Konto fehlt");
  await pickAccount(page, 3, "giro", /100\s*Girokonto/);
  await expect(page.getByTestId("expert-balance")).toHaveText("ausgeglichen");

  const preview = page.getByTestId("book-preview");
  await expect(preview).toContainText("Vorsteuer"); // 119 gross → 100 + 19 VSt
  await expect(preview).toContainText("100,00");
  await page.getByTestId("expert-post").click();
  await expect(page.getByTestId("expert-done")).toContainText("2026/1");
  await expect(page.getByTestId("row-0-debit")).toHaveValue("");
});

test("an amount in both Soll and Haben of one row is reported", async ({ page }) => {
  await createCompany(page);
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("mode-expert").click();
  await pickAccount(page, 0, "zins", /590\s*Zinsen/);
  await page.getByTestId("row-0-debit").fill("1,00");
  await page.getByTestId("row-0-credit").fill("1,00");
  await expect(page.getByTestId("expert-problems")).toContainText("Zeile 1: Betrag bitte nur in Soll oder Haben");
});

test("expert mode is remembered; without VAT there is no tax column", async ({ page }) => {
  await createCompany(page, "Ohne USt GmbH", { vat: false });
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("mode-expert").click();
  await page.reload();
  await expect(page.getByTestId("expert-grid")).toBeVisible();
  await expect(page.getByTestId("expert-grid").locator("th", { hasText: "Steuer" })).toHaveCount(0);
  await expect(page.getByTestId("row-0-tax")).toHaveCount(0);
});
