import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Geschäftspartner (C18): a new contact is only master data (no Personenkonto number yet);
// filter by Lieferant/Kunde, rename with a preview, delete an unused one.
test("Geschäftspartner: numbers, filter, rename with preview, delete", async ({ page }) => {
  await createCompany(page, "Partner GmbH");
  await page.getByRole("link", { name: "Geschäftspartner" }).click();
  await expect(page.getByText("Noch keine Geschäftspartner")).toBeVisible();

  await page.getByTestId("partner-add").click();
  await page.getByTestId("partner-name").fill("Lieferant Nord");
  await page.getByTestId("partner-iban").fill("DE89 3704 0044 0532 0130 00"); // public example IBAN
  await page.getByTestId("partner-create").click();
  await expect(page.getByTestId("partner-row-Lieferant Nord")).not.toContainText("70000");
  await expect(page.getByTestId("partner-row-Lieferant Nord")).toContainText("DE89370400440532013000");

  await page.getByTestId("partner-add").click();
  await page.getByTestId("partner-name").fill("Kunde Süd");
  await page.getByTestId("partner-role-supplier").uncheck();
  await page.getByTestId("partner-role-customer").check();
  await page.getByTestId("partner-create").click();
  await expect(page.getByTestId("partner-row-Kunde Süd")).toBeVisible();

  await page.getByTestId("partner-filter-kreditor").click();
  await expect(page.getByTestId("partner-row-Kunde Süd")).toHaveCount(0);
  await page.getByTestId("partner-filter-all").click();
  await page.getByTestId("partner-search").fill("süd");
  await expect(page.getByTestId("partner-row-Lieferant Nord")).toHaveCount(0);
  await page.getByTestId("partner-search").fill("");

  await page.getByTestId("partner-add").click();
  await page.getByTestId("partner-name").fill("");
  await page.getByTestId("partner-create").click();
  await expect(page.getByTestId("partner-form")).toBeVisible();
  await expect(page.getByText("name is empty")).toBeVisible();
  await page.getByRole("button", { name: "Abbrechen" }).click();

  await page.getByTestId("partner-edit-Lieferant Nord").click();
  await page.getByTestId("partner-name").fill("Nord Handel GmbH");
  await page.getByTestId("partner-check").click();
  await expect(page.getByTestId("partner-changes")).toContainText("Nord Handel GmbH");
  await page.getByTestId("partner-save").click();
  await expect(page.getByTestId("partner-row-Nord Handel GmbH")).toBeVisible();

  await page.getByTestId("partner-delete-Kunde Süd").click();
  await page.getByTestId("partner-confirm-delete-Kunde Süd").click();
  await expect(page.getByTestId("partners-message")).toContainText("gelöscht");
  await expect(page.getByTestId("partner-row-Kunde Süd")).toHaveCount(0);
});

// C18: a booking paid at once carries the partner without a Personenkonto; the journal shows it,
// and a rename shows on the booking.
test("booking with a Geschäftspartner: shown in the journal, rename follows", async ({ page }) => {
  await createCompany(page, "Partnerbuchung GmbH");
  await page.getByRole("link", { name: "Geschäftspartner" }).click();
  await page.getByTestId("partner-add").click();
  await page.getByTestId("partner-name").fill("Bank Gebühren AG");
  await page.getByTestId("partner-create").click();
  await expect(page.getByTestId("partner-row-Bank Gebühren AG")).toBeVisible();

  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill("2026-01-15");
  await page.getByTestId("book-amount").fill("10,00");
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-partner").fill("gebühr");
  await page.getByRole("option", { name: /Bank Gebühren AG/ }).click();
  await expect(page.getByTestId("book-partner")).toHaveValue("Bank Gebühren AG");
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toContainText("2026/1");
  await expect(page.getByTestId("book-partner")).toHaveValue("");

  await page.getByRole("link", { name: "Journal" }).click();
  await page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']").first().getByTestId("row-open").click();
  await expect(page.getByTestId("detail-partner").first()).toHaveText("Bank Gebühren AG");

  await page.getByRole("link", { name: "Geschäftspartner" }).click();
  await page.getByTestId("partner-edit-Bank Gebühren AG").click();
  await page.getByTestId("partner-name").fill("Hausbank AG");
  await page.getByTestId("partner-check").click();
  await page.getByTestId("partner-save").click();
  await expect(page.getByTestId("partner-row-Hausbank AG")).toBeVisible();

  await page.getByRole("link", { name: "Journal" }).click();
  await page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']").first().getByTestId("row-open").click();
  await expect(page.getByTestId("detail-partner").first()).toHaveText("Hausbank AG");
});

// C18: the Geschäftspartner column with badge in journal and Kontoblatt; the journal filters by partner.
test("Geschäftspartner column and filter in journal and Kontoblatt", async ({ page }) => {
  await createCompany(page, "Partnerspalte GmbH");
  await page.getByRole("link", { name: "Geschäftspartner" }).click();
  for (const name of ["Lieferant Ost", "Lieferant West"]) {
    await page.getByTestId("partner-add").click();
    await page.getByTestId("partner-name").fill(name);
    await page.getByTestId("partner-create").click();
    await expect(page.getByTestId(`partner-row-${name}`)).toBeVisible();
  }
  for (const [amount, partner] of [["10,00", "Ost"], ["20,00", "West"], ["30,00", ""]] as const) {
    await page.getByRole("link", { name: "Buchen" }).click();
    await page.getByTestId("direction-out").click();
    if (partner) await page.getByTestId("settle-account").click(); // Rechnung: Kreditor number at posting
    else await page.getByTestId("settle-paid").click();
    await page.getByTestId("book-date").fill("2026-01-15");
    await page.getByTestId("book-amount").fill(amount);
    await page.getByTestId("book-counter").fill("zins");
    await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
    if (partner) {
      await page.getByTestId("book-partner").fill(partner);
      await page.getByRole("option", { name: new RegExp(`Lieferant ${partner}`) }).click();
    }
    await page.getByTestId("book-post").click();
    await expect(page.getByTestId("book-done")).toBeVisible();
  }

  await page.getByRole("link", { name: "Journal" }).click();
  const rows = page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']");
  await expect(rows).toHaveCount(3);
  await expect(page.getByTestId("journal-table").getByRole("columnheader", { name: /Geschäftspartner/ })).toBeVisible();
  await expect(page.getByTestId("journal-table").getByTestId("partner-cell").filter({ hasText: "Lieferant Ost" })).toContainText("Kreditor");

  await page.getByTestId("filter-more").click();
  await page.getByTestId("filter-partner").fill("west");
  await page.getByRole("option", { name: /Lieferant West/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("20,00");
  await page.getByTestId("filter-partner").fill("");
  await expect(rows).toHaveCount(3);

  await expect(page.getByTestId("journal-table").getByTestId("partner-cell").filter({ hasText: "Lieferant Ost" })).toContainText("70000");
  await expect(page.getByTestId("journal-table").getByTestId("partner-cell").filter({ hasText: "Lieferant West" })).toContainText("70001");

  await page.goto("/accounts?account=590&from=2026-01-01&to=2026-12-31");
  const ledger = page.getByTestId("partner-cell");
  await expect(ledger).toHaveCount(2);
  await expect(ledger.filter({ hasText: "Lieferant West" })).toContainText("Kreditor");

  // The Personenkonto (Nebenbuch) of the Sammelkonto: Verbindlichkeiten lines carry the Kreditor.
  await page.getByRole("link", { name: "Geschäftspartner" }).click();
  await expect(page.getByTestId("partner-row-Lieferant Ost")).toContainText("70000");
});

// C18: "Auf Rechnung" needs a partner and books against the Sammelkonto.
test("on account: needs a partner and books against Verbindlichkeiten", async ({ page }) => {
  await createCompany(page, "Rechnung GmbH");
  await page.getByRole("link", { name: "Geschäftspartner" }).click();
  await page.getByTestId("partner-add").click();
  await page.getByTestId("partner-name").fill("Lieferant Süd");
  await page.getByTestId("partner-create").click();
  await expect(page.getByTestId("partner-row-Lieferant Süd")).toBeVisible();

  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("settle-account").click();
  await expect(page.getByTestId("book-collective")).toContainText("200");
  await page.getByTestId("book-date").fill("2026-01-20");
  await page.getByTestId("book-amount").fill("50,00");
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await expect(page.getByTestId("book-needs-partner")).toBeVisible();
  await expect(page.getByTestId("book-post")).toBeDisabled();
  await page.getByTestId("book-partner").fill("süd");
  await page.getByRole("option", { name: /Lieferant Süd/ }).click();
  await expect(page.getByTestId("book-preview")).toContainText("200");
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toContainText("2026/1");
});

// C18 Personenkonto view: the Kreditor number is a Kontoblatt (its lines on the Sammelkonto
// Verbindlichkeiten), linked from the partner list, which shows its Saldo.
test("Personenkonto: Kontoblatt of a Kreditor and Saldo in the partner list", async ({ page }) => {
  await createCompany(page, "Personenkonto GmbH");
  await page.getByRole("link", { name: "Geschäftspartner" }).click();
  await page.getByTestId("partner-add").click();
  await page.getByTestId("partner-name").fill("Lieferant Nord");
  await page.getByTestId("partner-create").click();
  await expect(page.getByTestId("partner-row-Lieferant Nord")).toBeVisible();

  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("settle-account").click();
  await page.getByTestId("book-date").fill("2026-01-20");
  await page.getByTestId("book-amount").fill("50,00");
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-partner").fill("nord");
  await page.getByRole("option", { name: /Lieferant Nord/ }).click();
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toContainText("2026/1");

  await page.getByRole("link", { name: "Geschäftspartner" }).click();
  await expect(page.getByTestId("personal-saldo-70000")).toContainText("50,00");
  await page.getByTestId("personal-link-70000").click();

  await expect(page).toHaveURL(/account=70000/);
  const rows = page.getByTestId("ledger-table").locator("tbody tr");
  await expect(rows.first()).toContainText("590");
  await expect(rows.first()).toContainText("50,00");
  await expect(page.getByTestId("ledger-closing")).toContainText("50,00");
});
