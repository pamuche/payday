import { expect, type Page } from "@playwright/test";

/** German UI, a new company with the invented test chart, VAT Soll monthly. Returns its name. */
export async function createCompany(page: Page, prefix = "E2E GmbH"): Promise<string> {
  const name = `${prefix} ${Date.now()}`;
  await page.goto("/settings");
  await page.getByTestId("language").selectOption("de");
  await page.getByTestId("new-company").click();
  await page.getByLabel(/^Firmenname/).fill(name);
  await page.getByLabel(/^Rechtsform/).selectOption("gmbh");
  await page.getByTestId("setup-next").click();
  await page.getByLabel(/^Kontenrahmen/).selectOption("testframe");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-next").click();
  await page.getByLabel(/^Umsatzsteuer/).first().check();
  await page.getByLabel(/^Versteuerung/).selectOption("soll");
  await page.getByLabel(/^Voranmeldungszeitraum/).selectOption("monthly");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-create").click();
  await expect(page.getByTestId("company-switcher").locator("option:checked")).toHaveText(name);
  return name;
}
