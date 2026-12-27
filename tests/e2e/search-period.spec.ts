import { expect, test, type Page } from "@playwright/test";
import { createCompany, openFilters } from "./helpers.js";

// Period picker in the journal (as on SuSa and Kontoblatt); one search field in Kontoblatt and SuSa.
async function book(page: Page, date: string, amount: string, text: string, search: string, option: RegExp) {
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill(date);
  await page.getByTestId("book-amount").fill(amount);
  await page.getByTestId("book-text").fill(text);
  await page.getByTestId("book-counter").fill(search);
  await page.getByRole("option", { name: option }).click();
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toBeVisible();
}
const journalRows = (page: Page) => page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']");

test("journal period, Kontoblatt and SuSa search", async ({ page }) => {
  await createCompany(page, "Suche GmbH");
  await book(page, "2026-01-15", "40,00", "Zinsen Januar", "zins", /590\s*Zinsen/);
  await book(page, "2026-04-10", "55,50", "Zinsen April", "zins", /590\s*Zinsen/);
  await book(page, "2026-04-12", "800,00", "Miete April", "miete", /530\s*Miete/);

  // journal: whole year, then the 2nd quarter
  await page.getByRole("link", { name: "Journal" }).click();
  await expect(journalRows(page)).toHaveCount(3);
  await page.getByTestId("period").selectOption({ label: "2. Quartal" });
  await expect(journalRows(page)).toHaveCount(2);
  await page.getByTestId("filter-text").fill("zins");
  await expect(journalRows(page)).toHaveCount(1);

  // Kontoblatt 590: search by text and by amount
  await page.goto("/accounts?account=590&from=2026-01-01&to=2026-12-31");
  await page.getByTestId("ledger-search").fill("april");
  await expect(page.getByRole("cell", { name: "Zinsen April" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Zinsen Januar" })).toHaveCount(0);
  await page.getByTestId("ledger-search").fill("40,00");
  await expect(page.getByRole("cell", { name: "Zinsen Januar" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Zinsen April" })).toHaveCount(0);
  // "Filter" next to search and period: amount range, counted on the button
  await page.getByTestId("ledger-search").fill("");
  await openFilters(page);
  await page.getByTestId("filter-min").fill("50,00");
  await expect(page.getByTestId("filter-more")).toContainText("1");
  await expect(page.getByRole("cell", { name: "Zinsen April" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Zinsen Januar" })).toHaveCount(0);
  await page.getByTestId("filter-reset").click();
  await expect(page.getByRole("cell", { name: "Zinsen Januar" })).toBeVisible();

  // SuSa: search by name and number, also inside the tree
  await page.getByRole("link", { name: "SuSa" }).click();
  await page.getByTestId("susa-search").fill("miete");
  await expect(page.getByTestId("susa-530")).toBeVisible();
  await expect(page.getByTestId("susa-590")).toHaveCount(0);
  await page.getByTestId("susa-search").fill("590");
  await expect(page.getByTestId("susa-590")).toBeVisible();
  await expect(page.getByTestId("susa-530")).toHaveCount(0);
  await page.getByTestId("susa-structure").selectOption("numbers");
  await expect(page.getByTestId("susa-590")).toBeVisible();
  await expect(page.getByTestId("susa-530")).toHaveCount(0);
  await page.getByTestId("susa-structure").selectOption("flat");
});
