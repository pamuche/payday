import { expect, test, type Page } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Batch editing (C15) in the journal: select, change, preview, apply, undo.

async function book(page: Page, amount: string, text: string) {
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("mode-simple").click();
  await page.getByTestId("book-date").fill("2026-04-01");
  await page.getByTestId("book-amount").fill(amount);
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-text").fill(text);
  await expect(page.getByTestId("book-preview")).toContainText(amount);
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-amount")).toHaveValue("");
}

const rows = (page: Page) => page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']");

test("replace the bank account on two posted bookings: Storno + new entry each, then undo", async ({ page }) => {
  await createCompany(page, "Stapel GmbH");
  await book(page, "10,00", "Eins");
  await book(page, "20,00", "Zwei");
  await book(page, "30,00", "Drei");
  await page.getByRole("link", { name: "Journal" }).click();
  await expect(rows(page)).toHaveCount(3);

  await rows(page).nth(0).getByTestId("row-select").check();
  await rows(page).nth(1).getByTestId("row-select").check();
  await page.getByTestId("batch-open").click();
  await page.getByTestId("batch-from-0").fill("giro");
  await page.getByRole("option", { name: /100\s*Girokonto/ }).click();
  await page.getByTestId("batch-to-0").fill("kasse");
  await page.getByRole("option", { name: /105\s*Barkasse/ }).click();

  await page.getByTestId("batch-preview").click();
  const items = page.getByTestId("batch-item");
  await expect(items).toHaveCount(2);
  await expect(page.getByTestId("batch-action")).toHaveText([/Storno \+ Neubuchung.*Storno 2026\/4, neu 2026\/5/, /Storno \+ Neubuchung.*Storno 2026\/6, neu 2026\/7/]);
  await expect(items.first()).toContainText("105 Barkasse");
  await expect(rows(page)).toHaveCount(3); // the preview changed nothing

  await page.getByTestId("batch-apply").click();
  await expect(page.getByTestId("journal-message")).toContainText("Stapel auf 2 Buchungen angewendet.");
  await expect(rows(page)).toHaveCount(7);
  const statuses = page.getByTestId("journal-table").getByTestId("entry-status");
  await expect(statuses).toHaveText(["storniert", "storniert", "gebucht", "Storno", "gebucht", "Storno", "gebucht"]);
  await expect(rows(page).nth(4).locator('td[data-col="credit"]')).toHaveText("105 Barkasse");
  await expect(rows(page).nth(2).locator('td[data-col="credit"]')).toHaveText("100 Girokonto"); // not selected

  // undo by the same rules: the two new entries are reversed and the originals posted again
  await page.getByTestId("batch-undo").click();
  await expect(page.getByTestId("batch-item")).toHaveCount(2);
  await page.getByTestId("batch-undo-confirm").click();
  await expect(page.getByTestId("journal-message")).toContainText("Stapel rückgängig gemacht (2 Buchungen).");
  await expect(rows(page)).toHaveCount(11);
  await expect(rows(page).nth(10).locator('td[data-col="credit"]')).toHaveText("100 Girokonto");
  await expect(page.getByTestId("batch-history")).toContainText("rückgängig gemacht");
});

test("a batch with a reversed booking is refused as a whole", async ({ page }) => {
  await createCompany(page, "Stapel Nein GmbH");
  await book(page, "10,00", "Eins");
  await book(page, "20,00", "Zwei");
  await page.getByRole("link", { name: "Journal" }).click();
  await rows(page).nth(0).getByTestId("row-open").click();
  await page.getByTestId("entry-storno").click();
  await page.getByTestId("storno-confirm").click();
  await expect(rows(page)).toHaveCount(3);

  await page.getByTestId("journal-select-all").check();
  await page.getByTestId("batch-open").click();
  await page.getByTestId("batch-text-on").check();
  await page.getByTestId("batch-text").fill("Neu");
  await page.getByTestId("batch-preview").click();
  await expect(page.getByTestId("batch-result")).toContainText("Nicht möglich");
  await expect(page.getByTestId("batch-apply")).toBeDisabled();
  await page.getByTestId("batch-close").click();
  await expect(rows(page)).toHaveCount(3);
});

test("batch editing in the Kontoblatt: move two bookings from 590 to 530", async ({ page }) => {
  await createCompany(page, "Stapel Konto GmbH");
  await book(page, "10,00", "Eins");
  await book(page, "20,00", "Zwei");
  await page.goto("/accounts?account=590&from=2026-01-01&to=2026-12-31");
  const lines = page.getByTestId("ledger-table").locator("tbody tr[data-testid^='row-']");
  await expect(lines).toHaveCount(2);
  await page.getByTestId("ledger-select-all").check();
  await page.getByTestId("batch-open").click();
  await page.getByTestId("batch-from-0").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("batch-to-0").fill("miete");
  await page.getByRole("option", { name: /530\s*Miete/ }).click();
  await page.getByTestId("batch-preview").click();
  await expect(page.getByTestId("batch-item")).toHaveCount(2);
  await page.getByTestId("batch-apply").click();
  // 590 now holds the two originals and their Stornos; the balance is 0
  await expect(lines).toHaveCount(4);
  await expect(page.getByTestId("ledger-totals")).toContainText("30,00");
  await page.goto("/accounts?account=530&from=2026-01-01&to=2026-12-31");
  await expect(lines).toHaveCount(2);
});

test("set a Geschäftspartner on two posted bookings in a batch (C18): Storno + new, partner column filled", async ({ page }) => {
  await createCompany(page, "Stapel Partner GmbH");
  await page.getByRole("link", { name: "Geschäftspartner" }).click();
  await page.getByTestId("partner-add").click();
  await page.getByTestId("partner-name").fill("Lieferant Ost");
  await page.getByTestId("partner-create").click();
  await expect(page.getByTestId("partner-row-Lieferant Ost")).toBeVisible();
  await book(page, "10,00", "Eins");
  await book(page, "20,00", "Zwei");
  await page.getByRole("link", { name: "Journal" }).click();
  await expect(rows(page)).toHaveCount(2);

  await rows(page).nth(0).getByTestId("row-select").check();
  await rows(page).nth(1).getByTestId("row-select").check();
  await page.getByTestId("batch-open").click();
  await page.getByTestId("batch-party-on").check();
  await page.getByTestId("batch-party").fill("ost");
  await page.getByRole("option", { name: /Lieferant Ost/ }).click();
  await page.getByTestId("batch-party-account").fill("giro");
  await page.getByRole("option", { name: /100\s*Girokonto/ }).click();

  await page.getByTestId("batch-preview").click();
  await expect(page.getByTestId("batch-item")).toHaveCount(2);
  await expect(page.getByTestId("batch-action").first()).toContainText("Storno + Neubuchung");
  await expect(page.getByTestId("batch-item").first()).toContainText("(Lieferant Ost)");

  await page.getByTestId("batch-apply").click();
  await expect(page.getByTestId("journal-message")).toContainText("Stapel auf 2 Buchungen angewendet.");
  await expect(rows(page)).toHaveCount(6);
  await expect(page.getByTestId("journal-table").getByTestId("partner-cell").filter({ hasText: "Lieferant Ost" })).not.toHaveCount(0);

  await page.getByTestId("filter-more").click();
  await page.getByTestId("filter-partner").fill("ost");
  await page.getByRole("option", { name: /Lieferant Ost/ }).click();
  await expect(rows(page)).toHaveCount(2); // only the two corrected entries carry the partner
});
