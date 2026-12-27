import { expect, test } from "@playwright/test";
import { createCompany, choose } from "./helpers.js";

// Kontoblatt header icons: + books on the account shown, ✎ edits it; SuSa: edit an account in place.
test("Kontoblatt: '+' (Buchen auf diesem Konto) in the header, with the account prefilled", async ({ page }) => {
  await createCompany(page, "Aktion GmbH");
  await page.goto("/accounts?account=590&from=2026-01-01&to=2026-12-31");
  await expect(page.getByTestId("ledger-sum")).toBeVisible();
  await expect(page.getByTestId("panel-header").getByTestId("ledger-book-open")).toBeVisible(); // "+" next to the account name
  // change account and edit account only on mouse-over of the title
  await page.getByTestId("ledger-sum").hover();
  await expect(page.getByTestId("ledger-account-change")).toHaveCSS("opacity", "0");
  await expect(page.getByTestId("ledger-edit")).toHaveCSS("opacity", "0");
  await page.getByTestId("ledger-title").hover();
  await expect(page.getByTestId("ledger-account-change")).toHaveCSS("opacity", "1");
  await expect(page.getByTestId("ledger-edit")).toHaveCSS("opacity", "1");
  await page.getByTestId("ledger-book-open").click();
  const book = page.getByTestId("ledger-book");
  await expect(book.getByTestId("row-0-account")).toHaveValue(/590/);
  await book.getByTestId("expert-date").fill("2026-03-02");
  await book.getByTestId("expert-text").fill("Zinsen März");
  await book.getByTestId("row-0-debit").fill("12,00");
  await book.getByTestId("row-1-account").fill("giro");
  await page.getByRole("option", { name: /100\s*Girokonto/ }).click();
  await book.getByTestId("row-1-credit").fill("12,00");
  await book.getByTestId("expert-post").click();
  await expect(book.getByTestId("expert-done")).toContainText("2026/1");
  // the Kontoblatt shows the new booking at once; the grid is ready for the next one on 590
  await expect(page.getByTestId("ledger-sum")).toContainText("12,00");
  await expect(book.getByTestId("row-0-account")).toHaveValue(/590/);
  await page.getByTestId("ledger-book-close").click();
  await expect(page.getByTestId("ledger-book")).toHaveCount(0);

  await page.getByTestId("ledger-edit").click(); // ✎ in the header
  await page.getByTestId("acc-name").fill("Zinsaufwand");
  await page.getByTestId("acc-check").click();
  await page.getByTestId("acc-save").click();
  await expect(page.getByRole("heading", { name: /590.*Zinsaufwand/ })).toBeVisible();
});

test("SuSa: an existing account is edited from its row", async ({ page }) => {
  await createCompany(page, "Susa Edit GmbH");
  await page.getByRole("link", { name: "SuSa" }).click();
  await choose(page, "susa-accounts", "all");
  await page.getByTestId("susa-edit-530").click();
  await expect(page.getByTestId("acc-name")).toHaveValue("Miete");
  await page.getByTestId("acc-name").fill("Miete Büro");
  await page.getByTestId("acc-color-green").click();
  await page.getByTestId("acc-check").click();
  await page.getByTestId("acc-save").click();
  await expect(page.getByTestId("susa-added")).toContainText("530");
  await expect(page.getByTestId("susa-530")).toContainText("Miete Büro");
  await expect(page.getByTestId("susa-530")).toHaveAttribute("style", /mark-green/);
});
