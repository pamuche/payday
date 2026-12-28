import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Setup wizard (A1) end to end: the real server creates the company and installs its chart.
test("a new company is set up with the wizard and selected", async ({ page }) => {
  await createCompany(page);
  await expect(page).toHaveURL(/\/$/);
});

// VAT step: one heading (the panel), a clear checkbox with help, Soll and monthly prefilled,
// the VAT details only once VAT is switched on.
test("VAT step: one heading, defaults, details only when switched on", async ({ page }) => {
  await page.goto("/settings");
  await page.evaluate(() => localStorage.setItem("payday.language", "de"));
  await page.reload();
  await page.getByTestId("new-company").click();
  await page.getByLabel(/^Firmenname/).fill(`USt GmbH ${Date.now()}`);
  await page.getByLabel(/^Rechtsform/).selectOption("gmbh");
  await page.getByTestId("setup-next").click();
  await page.getByLabel(/^Kontenrahmen/).selectOption("testframe");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-next").click();

  await expect(page.locator("legend", { hasText: /^Umsatzsteuer$/ })).toHaveCount(0);
  await expect(page.getByText("Kleinunternehmer (§ 19 UStG)")).toBeVisible();
  await expect(page.getByLabel(/^Versteuerung/)).toHaveCount(0);
  await page.getByLabel(/^Umsatzsteuerpflichtig/).check();
  await expect(page.getByLabel(/^Versteuerung/)).toHaveValue("soll");
  await expect(page.getByLabel(/^Voranmeldungszeitraum/)).toHaveValue("monthly");
  await expect(page.getByLabel(/^Gültig ab/)).not.toHaveValue("");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-create").click();
  await expect(page.getByTestId("current-company")).toContainText("USt GmbH");
});
