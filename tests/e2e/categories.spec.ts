import { expect, test, type Page } from "@playwright/test";
import { createCompany, openFilters } from "./helpers.js";

// Booking categories (C14): define in the settings, set when booking, change after posting,
// filter the journal and the SuSa.

async function book(page: Page, o: { date: string; amount: string; text: string; cats?: Record<string, string> }) {
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("mode-simple").click();
  await page.getByTestId("book-date").fill(o.date);
  await page.getByTestId("book-amount").fill(o.amount);
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-text").fill(o.text);
  for (const [k, v] of Object.entries(o.cats ?? {})) {
    const f = page.getByTestId(`cat-${k}`);
    if ((await f.evaluate((el) => el.tagName)) === "SELECT") await f.selectOption(v);
    else await f.fill(v);
  }
  await expect(page.getByTestId("book-preview")).toContainText(o.amount);
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-amount")).toHaveValue("");
  await expect(page.getByTestId("book-done")).toBeVisible();
}

test("categories: define, book with them, change after posting, filter journal and SuSa", async ({ page }) => {
  await createCompany(page, "Kategorie GmbH");

  // define two categories
  await page.getByRole("link", { name: "Einstellungen" }).click();
  await page.getByTestId("category-add").click();
  await page.getByTestId("category-0").getByTestId("category-name").fill("Projekt");
  await page.getByTestId("category-0").getByTestId("category-values").fill("Neubau\nSanierung");
  await page.getByTestId("category-add").click();
  await page.getByTestId("category-1").getByTestId("category-name").fill("Bereich");
  await page.getByTestId("category-save").click();
  await expect(page.getByTestId("category-saved")).toBeVisible();
  await expect(page.getByTestId("category-0")).toContainText("Kennung: projekt");

  // book with and without categories
  await book(page, { date: "2026-03-01", amount: "100,00", text: "Mit Projekt", cats: { projekt: "Neubau", bereich: "Vertrieb" } });
  await book(page, { date: "2026-03-02", amount: "40,00", text: "Ohne Projekt" });

  // journal: one column per category; filter by value
  await page.getByRole("link", { name: "Journal" }).click();
  const headers = page.getByTestId("journal-table").locator("thead th");
  await expect(headers).toContainText(["Projekt", "Bereich"]);
  const rows = page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().locator('td[data-col="cat.projekt"]')).toHaveText("Neubau");
  await expect(rows.first().locator('td[data-col="cat.bereich"]')).toHaveText("Vertrieb");
  await page.getByTestId("filter-more").click();
  await page.getByTestId("filter-cat-projekt").selectOption("Neubau");
  await expect(rows).toHaveCount(1);
  await page.getByTestId("filter-cat-projekt").selectOption("");
  await expect(rows).toHaveCount(2);

  // change the categories of the posted second booking
  await rows.nth(1).getByTestId("row-open").click();
  await page.getByTestId("entry-cat-projekt").selectOption("Sanierung");
  await page.getByTestId("entry-categories-save").click();
  await expect(page.getByTestId("journal-message")).toContainText("Kategorien von Nr. 2026/2 gespeichert.");
  await expect(rows.nth(1).locator('td[data-col="cat.projekt"]')).toHaveText("Sanierung");
  // the entry itself is unchanged: still posted, same number, no Storno
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId("journal-table").getByTestId("entry-status")).toHaveText(["gebucht", "gebucht"]);

  // SuSa per project
  await page.getByRole("link", { name: "SuSa" }).click();
  await expect(page.getByTestId("susa-590")).toContainText("140,00");
  await openFilters(page);
  await page.getByTestId("filter-cat-projekt").selectOption("Sanierung");
  await expect(page.getByTestId("susa-590").locator("td").nth(3)).toHaveText("40,00");
});

test("a sixth category can't be added; a removed category's column disappears", async ({ page }) => {
  await createCompany(page, "Fünf GmbH");
  await page.getByRole("link", { name: "Einstellungen" }).click();
  for (let i = 0; i < 5; i++) {
    await page.getByTestId("category-add").click();
    await page.getByTestId(`category-${i}`).getByTestId("category-name").fill(`K${i}`);
  }
  await expect(page.getByTestId("category-add")).toBeDisabled();
  await page.getByTestId("category-save").click();
  await expect(page.getByTestId("category-saved")).toBeVisible();
  await page.getByTestId("category-4").getByTestId("category-remove").click();
  await page.getByTestId("category-save").click();
  await expect(page.getByTestId("category-saved")).toBeVisible();
  await page.getByRole("link", { name: "Journal" }).click();
  await page.getByTestId("journal-columns").click();
  await expect(page.getByTestId("col-toggle-cat.k3")).toBeVisible();
  await expect(page.getByTestId("col-toggle-cat.k4")).toHaveCount(0);
});
