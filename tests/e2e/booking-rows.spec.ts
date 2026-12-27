import { expect, test, type Page } from "@playwright/test";
import { createCompany } from "./helpers.js";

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
  await expect(rows(page).first().locator('td[data-col="credit"]')).toHaveText(""); // accounts only on their lines
  await expect(page.getByTestId("entry-drawer")).toHaveCount(0);
  await rows(page).first().click();
  await expect(page.getByTestId("account-line")).toHaveCount(0);
  await expect(rows(page).first().locator('td[data-col="credit"]')).toHaveText("105 Barkasse");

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
  // with the accounts shown below, the booking row keeps no., date, text and balance only
  await expect(kb.locator("tbody tr[data-testid^='row-'] td[data-col=\"amount\"]").first()).toHaveText("");
  await expect(kb.locator("tbody tr[data-testid^='row-'] td[data-col=\"balance\"]").first()).toHaveText("−10,00");
  await expect(kb.locator("tbody tr[data-testid^='row-'] td[data-col=\"balance\"] span").first()).toHaveClass(/text-danger/);
  // every account of the booking below it, this Kontoblatt's account in the accent colour
  await expect(kb.locator("tbody tr[data-testid^='row-'] td[data-col=\"counter\"]").first()).toHaveText("");
  const kbLines = kb.getByTestId("account-line");
  await expect(kbLines).toHaveCount(2);
  await expect(kbLines.first().locator('td[data-col="counter"]')).toHaveText("590 Zinsen");
  await expect(kbLines.first().locator('td[data-col="amount"]')).toHaveText("+10,00");
  await expect(kbLines.last().getByTestId("account-current")).toHaveText("100 Girokonto");
  await expect(kbLines.last().getByTestId("account-current")).toHaveClass(/text-accent/);
  await expect(kbLines.last().locator('td[data-col="amount"]')).toHaveText("−10,00");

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

// Strict mode: the drawer corrects a posted booking as Storno + new entry; account names open
// their Kontoblatt (click: this tab, middle-click: a new tab).
test("strict: correct in the drawer (Storno + new), account names open the Kontoblatt", async ({ page }) => {
  await createCompany(page, "Korrektur Streng GmbH");
  await book(page, "10,00", "Eins");
  await page.getByRole("link", { name: "Journal" }).click();
  await rows(page).first().hover();
  await rows(page).first().getByTestId("row-open").click();
  const drawer = page.getByTestId("entry-drawer");
  await drawer.getByTestId("entry-correct").click();
  await expect(drawer.getByTestId("entry-correct-hint")).toContainText("storniert");
  await drawer.getByLabel("Soll Zeile 1").fill("12,00");
  await drawer.getByLabel("Haben Zeile 2").fill("12,00");
  await drawer.getByTestId("expert-text").fill("Eins korrigiert");
  await drawer.getByTestId("expert-save").click();
  await expect(page.getByText(/korrigiert: Storno 2026\/2, neu 2026\/3/)).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByTestId("journal-table")).toContainText("Eins korrigiert");

  // account names in the drawer are links to the Kontoblatt
  await rows(page).filter({ hasText: "Eins korrigiert" }).first().getByTestId("row-open").click();
  await drawer.getByTestId("account-link-590").click({ button: "middle" });
  await expect(page.getByTestId("tab-1")).toContainText("590");
  await expect(page).toHaveURL(/journal/); // opened in the background
  await drawer.getByTestId("account-link-590").click();
  await expect(page).toHaveURL(/accounts\?account=590/);
  await expect(page.getByTestId("ledger-closing")).toContainText("12,00");

  // the main row's Gegenkonto links too (Kontoblatt 590 → Girokonto), without unfolding the booking
  const kbRows = page.getByTestId("ledger-table").locator("tbody tr[data-testid^='row-']");
  await kbRows.first().locator('td[data-col="counter"]').getByTestId("account-link-100").click();
  await expect(page).toHaveURL(/accounts\?account=100/);
  await page.getByRole("link", { name: "Journal" }).click();
  await rows(page).first().getByTestId("account-link-590").click();
  await expect(page).toHaveURL(/accounts\?account=590/);
  await expect(page.getByTestId("account-line")).toHaveCount(0);
});

// Relaxed mode with the accounts unfolded: every account line is edited in the table (account,
// amount, line text); a split booking too.
test("relaxed: edit account, amount and text on the account lines", async ({ page }) => {
  await createCompany(page, "Zeilen Konten GmbH", { relaxed: true });
  await book(page, "10,00", "Eins");
  await page.getByRole("link", { name: "Journal" }).click();
  await rows(page).first().click(); // unfold
  await expect(page.getByTestId("account-line")).toHaveCount(2);
  await rows(page).first().hover();
  await rows(page).first().getByTestId("row-edit").click();
  await expect(page.getByTestId("inline-amount")).toHaveCount(0); // amounts are on the lines now
  await page.getByTestId("inline-line-0-amount").fill("15,00");
  await page.getByTestId("inline-line-1-amount").fill("15,00");
  await page.getByTestId("inline-line-0-text").fill("Zinsen Q1");
  await page.getByTestId("inline-line-1-account").fill("kasse");
  // the dropdown floats above the table: not cut off by its scroll box or the cell
  const option = page.getByRole("option", { name: /105\s*Barkasse/ });
  const onTop = () =>
    option.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest("[role=option]") === el;
    });
  expect(await onTop()).toBe(true);
  await option.click();
  await page.getByTestId("row-save").click();
  await expect(page.getByTestId("journal-message")).toContainText("Buchung 2026/1 gespeichert.");
  await expect(rows(page)).toHaveCount(1);
  const lines = page.getByTestId("account-line");
  await expect(lines.first()).toContainText("15,00");
  await expect(lines.first()).toContainText("Zinsen Q1");
  await expect(lines.last()).toContainText("105 Barkasse");

  // an unbalanced change is refused by the server and nothing changes
  await rows(page).first().hover();
  await rows(page).first().getByTestId("row-edit").click();
  await page.getByTestId("inline-line-0-amount").fill("16,00");
  await page.getByTestId("row-save").click();
  await expect(page.getByTestId("journal-message")).not.toContainText("gespeichert");
  await page.getByTestId("inline-line-0-amount").press("Escape");
  await expect(lines.first()).toContainText("15,00");
});

// Ticking one booking keeps the other checkboxes hover-only; the batch bar above the table
// appears from two ticked bookings and clears the selection.
test("selection: other checkboxes stay hover-only; batch bar from two selections", async ({ page }) => {
  await createCompany(page, "Auswahl GmbH");
  await book(page, "10,00", "Eins");
  await book(page, "20,00", "Zwei");
  await page.getByRole("link", { name: "Journal" }).click();
  await rows(page).nth(0).hover();
  await rows(page).nth(0).getByTestId("row-select").check();
  await page.getByTestId("journal-table").locator("thead").hover();
  await expect(rows(page).nth(0).getByTestId("row-select")).toHaveCSS("opacity", "1");
  await expect(rows(page).nth(1).getByTestId("row-select")).toHaveCSS("opacity", "0");
  await expect(page.getByTestId("batch-bar")).toHaveCount(0);
  await rows(page).nth(1).hover();
  await rows(page).nth(1).getByTestId("row-select").check();
  await expect(page.getByTestId("batch-bar")).toContainText("2 Buchungen ausgewählt");
  await page.getByTestId("batch-open").click();
  await expect(page.getByTestId("batch-editor")).toBeVisible();
  await page.getByTestId("batch-clear").click();
  await expect(page.getByTestId("batch-bar")).toHaveCount(0);
  await expect(page.getByTestId("batch-editor")).toHaveCount(0);
});
