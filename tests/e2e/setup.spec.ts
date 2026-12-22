import { expect, test } from "@playwright/test";

// Setup wizard (A1) end to end: the real server creates the company and installs its chart.
test("a new company is set up with the wizard and selected", async ({ page }) => {
  const name = `E2E GmbH ${Date.now()}`;
  await page.goto("/settings");
  await page.getByTestId("language").selectOption("de");
  await page.getByTestId("new-company").click();
  await expect(page).toHaveURL(/\/setup$/);

  await page.getByLabel(/^Firmenname/).fill(name);
  await page.getByLabel(/^Rechtsform/).selectOption("gmbh");
  await page.getByTestId("setup-next").click();
  await page.getByLabel(/^Kontenrahmen/).selectOption("testframe");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-next").click(); // fiscal year: calendar year
  await page.getByLabel(/^Umsatzsteuer/).first().check();
  await page.getByLabel(/^Versteuerung|^Methode/).selectOption("soll");
  await page.getByLabel(/^Voranmeldung|^Zeitraum/).selectOption("monthly");
  await page.getByTestId("setup-next").click();
  await expect(page.getByTestId("setup-review")).toContainText(name);
  await page.getByTestId("setup-create").click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId("company-switcher").locator("option:checked")).toHaveText(name);
});
