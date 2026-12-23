import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Geschäftspartner (C18): create a Kreditor and a Debitor with automatic Personenkonto numbers,
// filter, rename with a preview, delete an unused one.
test("Geschäftspartner: numbers, filter, rename with preview, delete", async ({ page }) => {
  await createCompany(page, "Partner GmbH");
  await page.getByRole("link", { name: "Geschäftspartner" }).click();
  await expect(page.getByText("Noch keine Geschäftspartner")).toBeVisible();

  await page.getByTestId("partner-add").click();
  await page.getByTestId("partner-name").fill("Lieferant Nord");
  await page.getByTestId("partner-iban").fill("DE89 3704 0044 0532 0130 00"); // public example IBAN
  await page.getByTestId("partner-create").click();
  await expect(page.getByTestId("partner-row-Lieferant Nord")).toContainText("70000");
  await expect(page.getByTestId("partner-row-Lieferant Nord")).toContainText("DE89370400440532013000");

  await page.getByTestId("partner-add").click();
  await page.getByTestId("partner-name").fill("Kunde Süd");
  await page.getByTestId("partner-role-supplier").uncheck();
  await page.getByTestId("partner-role-customer").check();
  await page.getByTestId("partner-create").click();
  await expect(page.getByTestId("partner-row-Kunde Süd")).toContainText("10000");

  await page.getByTestId("partner-filter-kreditor").click();
  await expect(page.getByTestId("partner-row-Kunde Süd")).toHaveCount(0);
  await page.getByTestId("partner-filter-all").click();
  await page.getByTestId("partner-search").fill("100");
  await expect(page.getByTestId("partner-row-Lieferant Nord")).toHaveCount(0);
  await page.getByTestId("partner-search").fill("");

  await page.getByTestId("partner-add").click();
  await page.getByTestId("partner-name").fill("");
  await page.getByTestId("partner-create").click();
  await expect(page.getByTestId("partner-form")).toBeVisible();
  await expect(page.getByText("name is empty")).toBeVisible();
  await page.getByRole("button", { name: "Abbrechen" }).click();

  await page.getByTestId("partner-edit-Lieferant Nord").click();
  await page.getByTestId("partner-name").fill("Nord Handel GmbH");
  await page.getByTestId("partner-check").click();
  await expect(page.getByTestId("partner-changes")).toContainText("Nord Handel GmbH");
  await page.getByTestId("partner-save").click();
  await expect(page.getByTestId("partner-row-Nord Handel GmbH")).toContainText("70000");

  await page.getByTestId("partner-delete-Kunde Süd").click();
  await page.getByTestId("partner-confirm-delete-Kunde Süd").click();
  await expect(page.getByTestId("partners-message")).toContainText("gelöscht");
  await expect(page.getByTestId("partner-row-Kunde Süd")).toHaveCount(0);
});
