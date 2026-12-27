import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Bank file import (D6, D7, D7a, D7b) with the fixture statements.
const file = (path: string) => `tests/fixtures/bank/${path}`;

async function companyWithBank(page: Page, prefix: string) {
  const name = await createCompany(page, prefix);
  await page.getByRole("link", { name: "Bank", exact: true }).click();
  await expect(page.getByTestId("bank-none")).toBeVisible();
  await page.getByRole("link", { name: "Bankkonto einrichten" }).click();
  await page.getByTestId("bank-add").click();
  await page.getByTestId("bank-0-id").fill("gls-main");
  await page.getByTestId("bank-0-bank").fill("gls");
  await page.getByTestId("bank-0-account").fill("100");
  await page.getByTestId("bank-0-iban").fill("DE89370400440532013000"); // public example IBAN
  await page.getByTestId("settings-check").click();
  await page.getByTestId("settings-save").click();
  await expect(page.getByTestId("settings-saved")).toBeVisible();
  await page.getByRole("link", { name: "Bank", exact: true }).click();
  return name;
}
async function importFile(page: Page, path: string) {
  await page.getByTestId("bank-file").setInputFiles(file(path));
  await expect(page.getByTestId("bank-preview")).toBeVisible();
  await page.getByTestId("bank-save").click();
  await expect(page.getByTestId("bank-message")).toBeVisible();
}

test("import: preview, save, same file again, overlap, search, undo", async ({ page }) => {
  await companyWithBank(page, "Bankimport GmbH");
  await expect(page.getByTestId("bank-empty")).toBeVisible();
  await page.getByTestId("bank-file").setInputFiles(file("camt053/gls-2026-01.xml"));
  await expect(page.getByTestId("bank-count-new")).toHaveText("8");
  await expect(page.getByTestId("bank-preview")).toContainText("11.638,60");
  await expect(page.getByTestId("bank-preview")).toContainText("01.01.2026 – 31.01.2026");
  await expect(page.getByTestId("bank-empty")).toBeVisible(); // nothing stored yet
  await page.getByTestId("bank-save").click();
  await expect(page.getByTestId("bank-message")).toContainText("8 neu");
  await expect(page.getByTestId("bank-table").locator("tbody tr")).toHaveCount(8);

  await importFile(page, "camt053/gls-2026-01.xml");
  await expect(page.getByTestId("bank-message")).toContainText("0 neu, 8 schon vorhanden");
  await page.getByTestId("bank-file").setInputFiles(file("camt053/gls-2026-01-20-overlap.xml"));
  await expect(page.getByTestId("bank-warnings")).toContainText("20.01.2026 bis 31.01.2026 wurde schon einmal importiert");
  await page.getByTestId("bank-save").click();
  await expect(page.getByTestId("bank-table").locator("tbody tr")).toHaveCount(10);

  await page.getByTestId("bank-search").fill("miete 1.190,00");
  await expect(page.getByTestId("bank-table").locator("tbody tr")).toHaveCount(2);
  await page.getByTestId("bank-search").fill("");
  await page.getByTestId("bank-undo").first().click();
  await page.getByTestId("bank-undo-confirm").click();
  await expect(page.getByTestId("bank-message")).toContainText("entfernte Umsätze: 2");
  await expect(page.getByTestId("bank-table").locator("tbody tr")).toHaveCount(8);
});

test("possible duplicate from another format is decided by the user; wrong files are explained", async ({ page }) => {
  await companyWithBank(page, "Bankduplikat GmbH");
  await importFile(page, "camt053/gls-2026-01.xml");
  await importFile(page, "csv/gls/gls-2026-01.csv");
  await expect(page.getByTestId("bank-uncertain")).toContainText("Mögliche Duplikate: 1");
  await page.getByTestId("bank-filter-uncertain").click();
  await expect(page.getByTestId("bank-table")).toContainText("ähnlich: 08.01.2026 Telefon Muster GmbH");
  await page.getByTestId("bank-decide-duplicate").click();
  await expect(page.getByTestId("bank-uncertain")).toHaveCount(0);
  await page.getByTestId("bank-filter-all").click();
  await expect(page.getByTestId("bank-table").locator("tbody tr")).toHaveCount(8);

  await page.getByTestId("bank-file").setInputFiles(file("csv/dkb/dkb-2026-01.csv"));
  await expect(page.getByTestId("bank-error")).toContainText("Für die IBAN DE02120300000000202051 ist kein Bankkonto eingerichtet");
  await expect(page.getByTestId("bank-save")).toHaveCount(0);
});

test("unknown CSV: set up the import, save it as a file, load it in another company", async ({ page }) => {
  await companyWithBank(page, "Importkonfig GmbH");
  await page.getByTestId("bank-file").setInputFiles(file("csv/custom/beispielbank-2026-01.csv"));
  await expect(page.getByTestId("bank-error")).toContainText("Unbekanntes Format");
  await page.getByTestId("bank-configure").click();
  await expect(page.getByTestId("config-delimiter")).toHaveValue(",");
  await expect(page.getByTestId("config-date")).toHaveValue("DD/MM/YYYY");
  await expect(page.getByTestId("config-missing")).toContainText("Buchungsdatum, Verwendungszweck, Betrag");
  await page.getByTestId("config-name").fill("Beispielbank");
  await page.getByTestId("config-account").selectOption("gls-main");
  await page.getByTestId("config-mode").selectOption("split");
  for (const [field, name] of Object.entries({ booking_date: "Tag", value_date: "Wert", name: "Partner", iban: "Partner-IBAN", purpose: "Text 1", balance: "Stand", debit: "Abgang", credit: "Zugang" }))
    await page.getByTestId(`config-col-${field}`).selectOption(name);
  await page.getByText("Weitere Angaben").click();
  await page.getByTestId("config-more-Text 2").check();
  const result = page.getByTestId("config-result");
  await expect(result).toContainText("3 Umsätze, Anfangssaldo 5.000,00, Endsaldo 4.285,50");
  await expect(result).toContainText("Miete Januar Büro");
  await page.getByTestId("config-save").click();

  // the sample goes straight on to the import preview
  await expect(page.getByTestId("bank-count-new")).toHaveText("3");
  await page.getByTestId("bank-save").click();
  await expect(page.getByTestId("bank-table").locator("tbody tr")).toHaveCount(3);

  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByTestId("config-download").click()]);
  expect(saved.suggestedFilename()).toBe("beispielbank.yaml");
  const yaml = readFileSync(await saved.path(), "utf8");
  expect(yaml).toBe(readFileSync(file("import-configs/beispielbank.yaml"), "utf8"));

  // change it: checked first, then saved
  await page.getByTestId("config-edit").click();
  await page.getByTestId("config-name").fill("Beispielbank neu");
  await page.getByTestId("config-check").click();
  await expect(page.getByTestId("config-changes")).toContainText("Beispielbank neu");
  await page.getByTestId("config-save").click();
  await expect(page.getByTestId("config-beispielbank")).toContainText("Beispielbank neu");

  await companyWithBank(page, "Zweite GmbH");
  await expect(page.getByTestId("config-list")).toHaveCount(0);
  await page.getByTestId("config-load").setInputFiles({ name: "beispielbank.yaml", mimeType: "text/yaml", buffer: Buffer.from(yaml) });
  await expect(page.getByTestId("config-col-debit")).toHaveValue("Abgang");
  await page.getByTestId("config-save").click();
  await expect(page.getByTestId("bank-message")).toContainText("Beispielbank gespeichert");
  await page.getByTestId("bank-file").setInputFiles(file("csv/custom/beispielbank-2026-01.csv"));
  await expect(page.getByTestId("bank-count-new")).toHaveText("3");
  await page.getByTestId("config-load").setInputFiles({ name: "kaputt.yaml", mimeType: "text/yaml", buffer: Buffer.from("name: x") });
  await expect(page.getByTestId("bank-error")).toContainText("Die Import-Konfiguration ist ungültig");
});

test("anonymised GLS statement: rule from a transaction, proposals, order, booking", async ({ page }) => {
  await companyWithBank(page, "Regeln GmbH");
  await importFile(page, "camt052/gls-anonymous-2026-q4.xml");
  const rows = page.getByTestId("inbox-row");
  await expect(page.getByRole("heading", { name: "Zu buchen (62)" })).toBeVisible();
  await expect(page.getByTestId("inbox-book")).toBeDisabled();

  // a rule from the first supply payment; it catches the same company's other payments, too
  const water = rows.filter({ hasText: "Wasser Abschlag" }).first();
  await water.getByTestId("inbox-account").fill("Bürokosten");
  await page.keyboard.press("Enter");
  await expect(water.getByTestId("inbox-by")).toHaveText("selbst gewählt");
  await water.getByTestId("inbox-make-rule").click();
  await expect(page.getByTestId("rule-account")).toHaveValue(/531/);
  await expect(page.getByTestId("rule-trial")).toContainText("Passende offene Umsätze: 2.");
  await page.getByTestId("rule-save").click();
  await expect(page.getByTestId("bank-message")).toContainText("gespeichert");

  // rent, by the bank's booking text
  await page.getByTestId("rule-new").click();
  await page.getByTestId("rule-name").fill("Mieten");
  await page.getByTestId("rule-purposes").fill("Dauerauftragsgutschr");
  await page.getByTestId("rule-direction").selectOption("in");
  await page.getByTestId("rule-account").fill("402");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("rule-trial")).toContainText("Passende offene Umsätze: 26.");
  await page.getByTestId("rule-save").click();
  await expect(page.getByTestId("rule-row")).toHaveCount(2);
  await expect(page.getByTestId("rule-row").nth(1)).toContainText("Treffer: 26");
  await page.getByTestId("rule-up").nth(1).click();
  await expect(page.getByTestId("rule-row").first()).toContainText("Mieten");

  // changing a rule shows the change first
  await page.getByTestId("rule-edit").first().click();
  await page.getByTestId("rule-text").fill("Miete {name}");
  await page.getByTestId("rule-check").click();
  await expect(page.getByTestId("rule-changes")).toContainText("Miete {name}");
  await page.getByTestId("rule-save").click();
  await expect(rows.filter({ hasText: "Miete Partner 11" }).first()).toBeVisible();

  await page.getByTestId("inbox-more").click();
  await expect(page.getByTestId("inbox-book")).toHaveText("28 buchen");
  await rows.filter({ hasText: "Miete Partner 11" }).first().getByRole("checkbox").uncheck();
  await page.getByTestId("inbox-book").click();
  await expect(page.getByTestId("bank-message")).toContainText("Gebuchte Umsätze: 27.");
  await expect(page.getByRole("heading", { name: "Zu buchen (35)" })).toBeVisible();
  await expect(page.getByTestId("bank-table")).toContainText("gebucht");
  await expect(page.getByTestId("bank-undo")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("link", { name: "Journal", exact: true }).click();
  await expect(page.locator("main")).toContainText("Miete Partner 11");
});

test("loan instalments are split; a payment booked by hand is linked instead of booked twice", async ({ page }) => {
  await companyWithBank(page, "Darlehen GmbH");
  await page.getByRole("link", { name: "Buchen", exact: true }).click();
  await page.getByTestId("book-date").fill("13.11.2026");
  await page.getByTestId("book-amount").fill("306,01");
  await page.getByTestId("book-counter").fill("531");
  await page.keyboard.press("Enter");
  await page.getByTestId("book-text").fill("Grundsteuer von Hand");
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toBeVisible();

  await page.getByRole("link", { name: "Bank", exact: true }).click();
  await importFile(page, "camt052/gls-anonymous-2026-q4.xml");
  const booked = page.getByTestId("inbox-row").filter({ hasText: "Vermutlich schon gebucht" });
  await expect(booked).toHaveCount(1);
  await expect(booked).toContainText("vom 13.11.2026, Grundsteuer von Hand");
  await booked.getByTestId("inbox-account").fill("531");
  await page.keyboard.press("Enter");
  await expect(booked.getByRole("checkbox")).toBeEnabled();
  await expect(booked.getByRole("checkbox")).not.toBeChecked(); // never ticked by itself
  await expect(page.getByTestId("inbox-book")).toBeDisabled();
  await page.getByTestId("inbox-link").click();
  await expect(page.getByTestId("bank-message")).toContainText("Es wurde nichts neu gebucht");
  await expect(page.getByRole("heading", { name: "Zu buchen (61)" })).toBeVisible();
  await page.getByTestId("bank-unlink").click();
  await expect(page.getByRole("heading", { name: "Zu buchen (62)" })).toBeVisible();
  await page.getByTestId("inbox-link").click();
  await expect(page.getByRole("heading", { name: "Zu buchen (61)" })).toBeVisible();

  await page.getByTestId("rule-new").click();
  await page.getByTestId("rule-name").fill("Darlehen");
  await page.getByTestId("rule-purposes").fill("Tilgung");
  for (const [field, account] of [["rule-account", "200"], ["rule-interest", "590"]] as const) {
    await page.getByTestId(field).fill(account);
    await page.keyboard.press("Enter");
  }
  await expect(page.getByTestId("rule-trial")).toContainText("Passende offene Umsätze: 3.");
  await expect(page.getByTestId("rule-trial")).not.toContainText("Zins und Tilgung");
  await page.getByTestId("rule-save").click();
  await expect(page.getByTestId("inbox-split").first()).toHaveText("Tilgung 921,23 · Zins 1.334,77 auf 590 Zinsen");
  await page.getByTestId("inbox-more").click();
  await expect(page.getByTestId("inbox-book")).toHaveText("3 buchen");
  await page.getByTestId("inbox-book").click();
  await expect(page.getByTestId("bank-message")).toContainText("Gebuchte Umsätze: 3.");
});
