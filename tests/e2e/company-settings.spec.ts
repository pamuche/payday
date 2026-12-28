import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Company settings (A11): change a setting with a preview first, see locks after posting,
// add a later VAT setting, show the company.yaml and import a changed one.
test("company settings: preview, save, locks after posting, new VAT setting, file import", async ({ page }) => {
  const name = await createCompany(page, "Einstellung GmbH");
  await page.goto("/settings");
  await page.getByTestId(`company-row-${name}`).getByTestId("configure").click();
  await page.getByTestId("settings-nav-books").click();
  await expect(page.getByTestId("locked-chart")).toBeVisible();
  await expect(page.getByTestId("locked-fiscal_year")).toHaveCount(0);
  await page.getByTestId("settings-nav-company").click();

  const renamed = `${name} Neu`;
  await page.getByLabel(/^Firmenname/).fill(renamed);
  await page.getByTestId("settings-check").click();
  await expect(page.getByTestId("settings-changes")).toContainText(renamed);
  await page.getByTestId("settings-save").click();
  await expect(page.getByTestId("settings-saved")).toContainText("Gespeichert");
  await expect(page.getByTestId("current-company")).toHaveText(renamed);

  // Post one booking: fiscal year and the used VAT setting become read-only.
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("book-date").fill("2026-01-15");
  await page.getByTestId("book-amount").fill("50,00");
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toContainText("2026/1");

  await page.goto("/settings");
  await page.getByTestId(`company-row-${renamed}`).getByTestId("configure").click();
  await page.getByTestId("settings-nav-books").click();
  await expect(page.getByTestId("locked-fiscal_year")).toBeVisible();
  await page.getByTestId("settings-nav-vat").click();
  await expect(page.getByTestId("vat-period-0").getByLabel(/^Gültig ab/)).toBeDisabled();

  await page.getByTestId("vat-add").click();
  const added = page.getByTestId("vat-period-1");
  await added.getByLabel(/^Gültig ab/).fill("2027-01-01");
  await added.getByLabel(/^Voranmeldungszeitraum/).selectOption("quarterly");
  await page.getByTestId("settings-check").click();
  await expect(page.getByTestId("settings-changes")).toContainText("quarterly");
  await page.getByTestId("settings-save").click();
  await expect(page.getByTestId("settings-saved")).toContainText("Gespeichert");

  // The file shows the stored settings; importing a changed copy previews before saving.
  await page.getByTestId("settings-nav-transfer").click();
  await page.getByTestId("file-show").click();
  const yaml = await page.getByTestId("file-text").textContent();
  expect(yaml).toContain("valid_from: 2027-01-01");
  await page.getByTestId("file-import").setInputFiles({
    name: "company.yaml",
    mimeType: "text/yaml",
    buffer: Buffer.from(yaml!.replace(`name: ${renamed}`, `name: ${name} Import`)),
  });
  await expect(page.getByTestId("settings-changes")).toContainText(`${name} Import`);
  await page.getByTestId("settings-save").click();
  await expect(page.getByTestId("current-company")).toHaveText(`${name} Import`);
});

test("company settings: modules with dependency hint, bank account with IBAN check", async ({ page }) => {
  const name = await createCompany(page, "Module GmbH");
  await page.goto("/settings");
  await page.getByTestId(`company-row-${name}`).getByTestId("configure").click();

  await page.getByTestId("settings-nav-modules").click();
  await page.getByTestId("module-nebenkosten").check();
  await expect(page.getByTestId("module-missing")).toContainText("Mietverwaltung");
  await page.getByTestId("settings-check").click();
  await expect(page.getByTestId("settings-result")).toContainText("Nicht möglich");
  await page.getByTestId("module-mietverwaltung").check();
  await expect(page.getByTestId("module-missing")).toHaveCount(0);

  // one form over all sections: what was entered stays, also under "Darstellung", and is saved together
  await page.getByTestId("settings-nav-appearance").click();
  await expect(page.getByTestId("settings-dirty")).toBeVisible();
  await page.getByTestId("palette-klar").click();
  await page.waitForLoadState("networkidle");
  await page.getByTestId("settings-nav-banks").click();
  await page.getByTestId("bank-add").click();
  await page.getByTestId("bank-0-bank").fill("Musterbank");
  await page.getByTestId("bank-0-account").fill("100");
  await page.getByTestId("bank-0-iban").fill("DE00370400440532013000"); // wrong check digits
  await page.getByTestId("settings-check").click();
  await expect(page.getByTestId("settings-result")).toContainText("banks");
  // Public example IBAN from documentation, not a real account.
  await page.getByTestId("bank-0-iban").fill("DE89370400440532013000");
  await page.getByTestId("settings-check").click();
  await expect(page.getByTestId("settings-changes")).toContainText("modules.nebenkosten.enabled");
  await page.getByTestId("settings-save").click();
  await expect(page.getByTestId("settings-saved")).toContainText("Gespeichert");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-palette", "klar");
  await page.getByTestId("settings-nav-modules").click();
  await expect(page.getByTestId("module-nebenkosten")).toBeChecked();
  await page.getByTestId("settings-nav-banks").click();
  await expect(page.getByTestId("bank-0-iban")).toHaveValue("DE89370400440532013000");
});

test("company settings: configuring another company switches to it; the old address still works", async ({ page }) => {
  const first = await createCompany(page, "Wechsel A GmbH");
  const second = await createCompany(page, "Wechsel B GmbH");
  await page.goto("/settings");
  await page.getByTestId(`company-row-${first}`).getByTestId("configure").click();
  await expect(page.getByTestId("current-company")).toHaveText(first);
  await expect(page.getByLabel(/^Firmenname/)).toHaveValue(first);

  // the picker switches the company and stays in the section; not while entries are unsaved
  await page.getByTestId("settings-nav-banks").click();
  await page.getByTestId("bank-add").click();
  await expect(page.getByTestId("settings-company")).toBeDisabled();
  await page.getByTestId("settings-nav-companies").click();
  await expect(page.getByTestId(`company-row-${second}`).getByTestId("configure")).toBeDisabled();
  await page.getByTestId("settings-discard").click();
  await page.getByTestId("settings-nav-banks").click();
  await expect(page.getByTestId("bank-0")).toHaveCount(0);
  await page.getByTestId("settings-company").selectOption({ label: second });
  await expect(page.getByTestId("current-company")).toHaveText(second);
  await expect(page.getByTestId("settings-nav-banks")).toHaveAttribute("aria-current", "page");
  await page.goto("/company-settings");
  await expect(page.getByLabel(/^Firmenname/)).toHaveValue(second);
});
