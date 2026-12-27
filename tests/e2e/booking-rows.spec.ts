import { expect, test, type Page } from "@playwright/test";
import { choose, createCompany } from "./helpers.js";

// Booking lists (journal and Kontoblatt alike): checkboxes on mouse-over, icons at the end of a
// row, the drawer from the right, editing in the row (relaxed mode only), and the app-wide
// display settings (one or two lines; Soll/Haben columns or one amount with + and −).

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
const opacity = (page: Page, testId: string, row = 0) =>
  rows(page).nth(row).getByTestId(testId).evaluate((el) => getComputedStyle(el.closest("span") ?? el).opacity);

test("strict: checkbox and icons appear on mouse-over, no edit icon; the drawer shows details and Storno", async ({ page }) => {
  await createCompany(page, "Zeilen Streng GmbH");
  await book(page, "10,00", "Eins");
  await page.getByRole("link", { name: "Journal" }).click();
  await expect(rows(page)).toHaveCount(1);

  await page.getByTestId("journal-table").locator("thead").hover(); // pointer away from the row
  await expect(rows(page).first().getByTestId("row-select")).toHaveCSS("opacity", "0");
  await rows(page).first().hover();
  await expect(rows(page).first().getByTestId("row-select")).toHaveCSS("opacity", "1");
  expect(await opacity(page, "row-open")).toBe("1");
  await expect(rows(page).first().getByTestId("row-edit")).toHaveCount(0); // strict: only Storno

  await rows(page).first().getByTestId("row-open").click();
  const drawer = page.getByTestId("entry-drawer");
  await expect(drawer).toContainText("Buchung 2026/1");
  await expect(drawer.getByTestId("entry-detail")).toBeVisible();
  await expect(drawer.getByTestId("entry-storno")).toBeVisible();
  await expect(drawer.getByTestId("expert-save")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  // once one row is selected, all checkboxes stay visible
  await rows(page).first().getByTestId("row-select").check();
  await page.getByTestId("journal-table").locator("thead").hover();
  await expect(rows(page).first().getByTestId("row-select")).toHaveCSS("opacity", "1");
});

test("relaxed: edit date, text, amount and account in the row; detailed editing in the drawer; Kontoblatt the same", async ({ page }) => {
  await createCompany(page, "Zeilen Locker GmbH", { relaxed: true });
  await book(page, "10,00", "Eins");
  await page.getByRole("link", { name: "Journal" }).click();
  await rows(page).first().hover();
  await rows(page).first().getByTestId("row-edit").click();
  await expect(page.getByTestId("inline-text")).toHaveValue("Eins");
  await page.getByTestId("inline-text").fill("Eins geändert");
  await page.getByTestId("inline-amount").fill("12,50");
  await page.getByTestId("inline-credit").fill("kasse");
  await page.getByRole("option", { name: /105\s*Barkasse/ }).click();
  await page.getByTestId("row-save").click();
  await expect(page.getByTestId("journal-message")).toContainText("Buchung 2026/1 gespeichert.");
  await expect(rows(page)).toHaveCount(1); // changed in place, same number
  await expect(rows(page).first()).toContainText("Eins geändert");
  await expect(rows(page).first().locator('td[data-col="amount"]')).toHaveText("12,50");
  await expect(rows(page).first().locator('td[data-col="credit"]')).toHaveText("105 Barkasse");

  // one line per booking: a click unfolds the accounts, a second click folds them
  await rows(page).first().click();
  await expect(page.getByTestId("account-line")).toHaveCount(2);
  await expect(page.getByTestId("entry-drawer")).toHaveCount(0);
  await rows(page).first().click();
  await expect(page.getByTestId("account-line")).toHaveCount(0);

  // Escape cancels the row edit
  await rows(page).first().hover();
  await rows(page).first().getByTestId("row-edit").click();
  await page.getByTestId("inline-text").fill("verworfen");
  await page.getByTestId("inline-text").press("Escape");
  await expect(rows(page).first()).toContainText("Eins geändert");

  // the drawer opens the booking in the expert grid
  await rows(page).first().getByTestId("row-open").click();
  const drawer = page.getByTestId("entry-drawer");
  await expect(drawer.getByTestId("expert-text")).toHaveValue("Eins geändert");
  await drawer.getByTestId("expert-text").fill("Im Drawer geändert");
  await drawer.getByTestId("expert-save").click();
  await expect(page.getByTestId("journal-message")).toContainText("gespeichert");
  await expect(drawer).toHaveCount(0);
  await expect(rows(page).first()).toContainText("Im Drawer geändert");

  // Kontoblatt: same icons and editing
  await page.getByRole("link", { name: "Kontenblätter" }).click();
  await page.getByTestId("ledger-account").fill("kasse");
  await page.getByRole("option", { name: /105\s*Barkasse/ }).click();
  const kb = page.getByTestId("ledger-table").locator("tbody tr[data-testid^='row-']");
  await expect(kb).toHaveCount(1);
  await kb.first().hover();
  await kb.first().getByTestId("row-edit").click();
  await page.getByTestId("inline-amount").fill("13,00");
  await page.getByTestId("inline-amount").press("Enter");
  await expect(kb.first().locator('td[data-col="credit"]')).toHaveText("13,00");
});

test("display settings: multi-line (one account per line) and one amount column with + and − apply to every list", async ({ page }) => {
  await createCompany(page, "Anzeige GmbH");
  await book(page, "10,00", "Eins");
  await page.getByRole("link", { name: "Einstellungen" }).click();
  await page.getByTestId("display-rows").selectOption("two");
  await page.getByTestId("display-amounts").selectOption("signed");

  await page.getByRole("link", { name: "Journal" }).click();
  // one line per account, sorted into the columns: Soll account / Haben account, signed amount
  const lines = page.getByTestId("journal-table").getByTestId("account-line");
  await expect(lines).toHaveCount(2); // Zinsen, Girokonto
  await expect(lines.first().locator('td[data-col="debit"]')).toHaveText("590 Zinsen");
  await expect(lines.first().locator('td[data-col="credit"]')).toHaveText("");
  await expect(lines.first().locator('td[data-col="amount"]')).toHaveText("+10,00");
  await expect(lines.last().locator('td[data-col="credit"]')).toHaveText("100 Girokonto");
  await expect(lines.last().locator('td[data-col="amount"]')).toHaveText("−10,00");
  await expect(lines.last().locator('td[data-col="amount"] span')).toHaveClass(/text-danger/); // negative = red
  // the main row keeps number, date, text and total; the accounts are on their lines
  await expect(rows(page).first().locator('td[data-col="debit"]')).toHaveText("");
  await expect(rows(page).first().locator('td[data-col="amount"]')).toHaveText("10,00");
  // the account filtered by is marked on its lines
  await page.getByTestId("filter-more").click();
  await page.getByTestId("filter-account").fill("590");
  await expect(page.getByTestId("journal-table").getByTestId("account-current")).toHaveText("590 Zinsen");
  await page.getByTestId("filter-account").fill("");

  await page.getByRole("link", { name: "Kontenblätter" }).click();
  await page.getByTestId("ledger-account").fill("giro");
  await page.getByRole("option", { name: /100\s*Girokonto/ }).click();
  const kb = page.getByTestId("ledger-table");
  await expect(kb.getByRole("columnheader", { name: "Betrag" })).toBeVisible();
  await expect(kb.getByRole("columnheader", { name: /^Soll/ })).toHaveCount(0);
  await expect(kb.locator("tbody tr[data-testid^='row-'] td[data-col=\"amount\"]").first()).toHaveText("−10,00");
  await expect(kb.locator("tbody tr[data-testid^='row-'] td[data-col=\"balance\"]").first()).toHaveText("−10,00");
  await expect(kb.locator("tbody tr[data-testid^='row-'] td[data-col=\"balance\"] span").first()).toHaveClass(/text-danger/);
  // a booking between two accounts is complete in its first line: nothing is repeated below it
  await expect(kb.locator("tbody tr[data-testid^='row-'] td[data-col=\"counter\"]").first()).toHaveText("590 Zinsen");
  await expect(kb.getByTestId("account-line")).toHaveCount(0);

  // back to columns: Soll/Haben and S/H
  await page.getByRole("link", { name: "Einstellungen" }).click();
  await page.getByTestId("display-amounts").selectOption("columns");
  await page.getByTestId("display-rows").selectOption("one");
  await page.getByRole("link", { name: "Kontenblätter" }).click();
  await page.getByTestId("ledger-account").fill("giro");
  await page.getByRole("option", { name: /100\s*Girokonto/ }).click();
  await expect(kb.locator('td[data-col="credit"]').first()).toHaveText("10,00");
  await expect(kb.locator('td[data-col="balance"]').first()).toContainText("H");
  await expect(page.getByTestId("account-line")).toHaveCount(0);
});

async function bookSplit(page: Page) {
  const pick = async (row: number, search: string, option: RegExp) => {
    await page.getByTestId(`row-${row}-account`).fill(search);
    await page.getByRole("option", { name: option }).click();
  };
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("mode-expert").click();
  await page.getByTestId("expert-date").fill("2026-04-02");
  await page.getByTestId("expert-text").fill("Lieferant geteilt");
  await pick(0, "500", /500\s*Wareneinkauf normal/);
  await page.getByTestId("row-0-debit").fill("119,00");
  await pick(1, "zins", /590\s*Zinsen/);
  await page.getByTestId("row-1-debit").fill("5,00");
  await page.getByTestId("expert-add").click();
  await pick(2, "giro", /100\s*Girokonto/);
  await page.getByTestId("row-2-credit").fill("124,00");
  await page.getByTestId("expert-post").click();
  await expect(page.getByTestId("expert-done")).toBeVisible();
}

test("Kontoblatt: a split booking names its largest Gegenkonto and unfolds to the whole booking with Soll and Haben", async ({ page }) => {
  await createCompany(page, "Gegenkonto GmbH");
  await book(page, "10,00", "Eins");
  await bookSplit(page);
  await page.getByRole("link", { name: "Einstellungen" }).click();
  await page.getByTestId("display-amounts").selectOption("signed");

  await page.getByRole("link", { name: "Kontenblätter" }).click();
  await page.getByTestId("ledger-account").fill("giro");
  await page.getByRole("option", { name: /100\s*Girokonto/ }).click();
  const kb = page.getByTestId("ledger-table");
  const row = (text: string) => kb.locator("tbody tr[data-testid^='row-']").filter({ hasText: text });
  const lines = kb.getByTestId("account-line");
  const counter = row("Lieferant geteilt").locator('td[data-col="counter"]');
  await expect(row("Eins").getByTestId("ledger-unfold")).toHaveCount(0);
  await expect(counter).toContainText("500 Wareneinkauf normal");
  await expect(counter).toContainText("+ 2 weitere");

  await row("Lieferant geteilt").click();
  await expect(counter).toContainText("3 Gegenkonten");
  await expect(lines).toHaveCount(4);
  await expect(lines.getByTestId("line-side")).toHaveText(["Soll", "Soll", "Soll", "Haben"]);
  await expect(lines.filter({ hasText: "590 Zinsen" }).getByTestId("line-amount")).toHaveText("5,00");
  await expect(lines.filter({ hasText: "500 Wareneinkauf" }).getByTestId("line-amount")).toHaveText("100,00");
  await expect(lines.last().getByTestId("account-current")).toHaveText("100 Girokonto");
  await expect(lines.last().getByTestId("line-amount")).toHaveText("124,00");
  // the Betrag column holds only what changes this account's balance
  await expect(lines.locator('td[data-col="amount"]')).toHaveText(["", "", "", ""]);
  await expect(row("Lieferant geteilt").locator('td[data-col="amount"]')).toHaveText("−124,00");
  await row("Lieferant geteilt").click();
  await expect(lines).toHaveCount(0);

  // nothing to unfold: the click opens the booking
  await row("Eins").click();
  await expect(page.getByTestId("entry-drawer")).toContainText("Buchung 2026/1");
  await page.keyboard.press("Escape");

  // multi-line: split bookings are always unfolded, two-account bookings stay on one line
  await page.getByRole("link", { name: "Einstellungen" }).click();
  await page.getByTestId("display-rows").selectOption("two");
  await page.getByRole("link", { name: "Kontenblätter" }).click();
  await page.getByTestId("ledger-account").fill("giro");
  await page.getByRole("option", { name: /100\s*Girokonto/ }).click();
  await expect(lines).toHaveCount(4);
  await expect(kb.getByTestId("ledger-unfold")).toHaveCount(0);

  // a coloured Gegenkonto colours the whole row, also behind the row icons
  await page.getByRole("link", { name: "SuSa" }).click();
  await choose(page, "susa-accounts", "all");
  await page.getByTestId("susa-edit-590").click();
  await page.getByTestId("acc-color-blue").click();
  await page.getByTestId("acc-check").click();
  await page.getByTestId("acc-save").click();
  await expect(page.getByTestId("susa-590")).toHaveAttribute("style", /mark-blue/);
  await page.getByRole("link", { name: "Kontenblätter" }).click();
  await page.getByTestId("ledger-account").fill("giro");
  await page.getByRole("option", { name: /100\s*Girokonto/ }).click();
  await expect(row("Eins")).toHaveAttribute("style", /mark-blue/);
  const background = await row("Eins").evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(row("Eins").locator("td").last()).toHaveCSS("background-color", background);
});
