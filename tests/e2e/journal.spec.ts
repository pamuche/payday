import { expect, test, type Page } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Journal (M2): drafts, search, details, Storno and adjustable columns (C16).

async function book(page: Page, o: { date: string; amount: string; text: string; draft?: boolean }) {
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("mode-simple").click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill(o.date);
  await page.getByTestId("book-amount").fill(o.amount);
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-text").fill(o.text);
  await expect(page.getByTestId("book-preview")).toContainText(o.amount);
  await page.getByTestId(o.draft ? "book-draft" : "book-post").click();
  // the form is cleared only after a successful save; a message from the previous booking may still be shown
  await expect(page.getByTestId("book-amount")).toHaveValue("");
  await expect(page.getByTestId(o.draft ? "book-draft-done" : "book-done")).toBeVisible();
}

const journal = (page: Page) => page.getByRole("link", { name: "Journal" }).click();
const rows = (page: Page) => page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']");

test("a draft is posted from the journal; search finds entries by text and amount", async ({ page }) => {
  await createCompany(page, "Journal GmbH");
  await book(page, { date: "2026-01-15", amount: "50,00", text: "Kontoführung Januar" });
  await book(page, { date: "2026-01-20", amount: "75,00", text: "Zinsen Entwurf", draft: true });

  await journal(page);
  await expect(page.getByTestId("fy-label")).toHaveText("GJ 2026");
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByTestId("drafts-table")).toContainText("Zinsen Entwurf");
  await page.getByTestId("draft-post").click();
  await expect(page.getByTestId("journal-message")).toContainText("2026/2");
  await expect(page.getByTestId("drafts-table")).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);

  await page.getByTestId("filter-text").fill("januar");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Kontoführung Januar");
  // one search field over every column: amount, account name, date
  await page.getByTestId("filter-text").fill("75,00");
  await expect(rows(page)).toHaveCount(1);
  await page.getByTestId("filter-text").fill("zinsen");
  await expect(rows(page)).toHaveCount(2);
  await page.getByTestId("filter-text").fill("");
  // detailed filters only on demand
  await expect(page.getByTestId("filter-details")).toHaveCount(0);
  await page.getByTestId("filter-more").click();
  await page.getByTestId("filter-min").fill("60");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("75,00");
  await expect(page.getByTestId("filter-more")).toContainText("1");
  await page.getByTestId("filter-reset").click();
  await expect(rows(page)).toHaveCount(2);
});

test("Storno: the entry is reversed by a new numbered entry and both are marked", async ({ page }) => {
  await createCompany(page, "Storno GmbH");
  await book(page, { date: "2026-01-15", amount: "50,00", text: "Falsch gebucht" });
  await journal(page);
  await rows(page).first().getByTestId("row-open").click(); // a click on the row unfolds its accounts
  await expect(page.getByTestId("entry-detail")).toContainText("590 Zinsen");
  await page.getByTestId("entry-storno").click();
  await expect(page.getByTestId("storno-text")).toHaveValue("Storno zu Nr. 2026/1: Falsch gebucht");
  await page.getByTestId("storno-confirm").click();
  await expect(page.getByTestId("journal-message")).toContainText("Nr. 2026/1 storniert durch Nr. 2026/2");
  await expect(rows(page)).toHaveCount(2);
  const statuses = page.getByTestId("journal-table").getByTestId("entry-status");
  await expect(statuses).toHaveText(["storniert", "Storno"]);
  // the details stay open and now show the link; neither entry can be reversed again
  await expect(page.getByTestId("entry-detail")).toContainText("Storniert durch Nr. 2026/2");
  await expect(page.getByTestId("entry-storno")).toHaveCount(0);
});

test("columns can be hidden, moved, sorted and saved as a view; the layout survives a reload", async ({ page }) => {
  await createCompany(page, "Spalten GmbH");
  await book(page, { date: "2026-01-15", amount: "50,00", text: "Erste" });
  await book(page, { date: "2026-01-16", amount: "20,00", text: "Zweite" });
  await journal(page);
  const headers = page.getByTestId("journal-table").locator("thead th[data-col]"); // without the selection column

  await page.getByTestId("journal-columns").click();
  await page.getByTestId("col-toggle-status").uncheck();
  await page.getByTestId("col-toggle-tax").check();
  await page.getByTestId("col-left-amount").click(); // amount before credit
  await expect(headers).toHaveText(["Nr.", "Datum", "Dokumente", "Buchungstext", "Soll", "Betrag", "Haben", "Geschäftspartner", "Steuer", "Steuerbetrag"]);

  await page.getByTestId("sort-amount").click();
  await expect(rows(page).first()).toContainText("Zweite");
  await page.getByTestId("sort-amount").click();
  await expect(rows(page).first()).toContainText("Erste");

  await page.getByTestId("view-name").fill("Prüfung");
  await page.getByTestId("view-save").click();
  await page.reload();
  await expect(headers).toHaveText(["Nr.", "Datum", "Dokumente", "Buchungstext", "Soll", "Betrag ▼", "Haben", "Geschäftspartner", "Steuer", "Steuerbetrag"]);

  await page.getByTestId("journal-columns").click();
  await page.getByTestId("journal-columns-reset").click();
  await expect(headers).toHaveText(["Nr.", "Datum", "Dokumente", "Buchungstext", "Soll", "Haben", "Betrag", "Geschäftspartner", "Steuer", "Status"]);
  await page.getByTestId("view-select").selectOption("Prüfung");
  await expect(headers).toContainText(["Steuerbetrag"]);
});
