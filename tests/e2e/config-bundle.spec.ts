import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// The whole configuration as a zip file (PLAN A9): export, a new company from it, import with a preview.

test("export a configuration, create a company from it, import it into another one", async ({ page }, info) => {
  const source = await createCompany(page, "Vorlage GmbH");
  await page.goto("/settings");
  await page.getByTestId(`company-row-${source}`).getByTestId("configure").click();
  await page.getByTestId("settings-nav-transfer").click();
  const download = page.waitForEvent("download");
  await page.getByTestId("bundle-export").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^vorlage-gmbh-\d+-config\.zip$/);
  const zip = info.outputPath("config.zip");
  await file.saveAs(zip);

  // the same configuration again: nothing to save
  await page.getByTestId("bundle-file").setInputFiles(zip);
  await expect(page.getByTestId("bundle-preview")).toContainText("Keine Änderungen");
  await expect(page.getByTestId("bundle-save")).toHaveCount(0);

  // a new company; the taken name gets a number and can be changed
  await page.goto("/settings");
  await page.getByTestId("bundle-file").setInputFiles(zip);
  await expect(page.getByTestId("bundle-name")).toHaveValue(`${source} (2)`);
  await expect(page.getByTestId("bundle-contents")).toContainText("Konten");
  await page.getByTestId("bundle-name").fill(source);
  await page.getByTestId("bundle-save").click();
  await expect(page.getByTestId("bundle-issues")).toContainText("Es gibt schon eine Firma");
  const copy = `Kopie ${source}`;
  await page.getByTestId("bundle-name").fill(copy);
  await page.getByTestId("bundle-check").click();
  await expect(page.getByTestId("bundle-issues")).toHaveCount(0);
  await page.getByTestId("bundle-save").click();
  await expect(page.getByTestId("current-company")).toHaveText(copy);
  await expect(page.getByTestId("bundle-preview")).toHaveCount(0);

  // into the copy: the preview shows the one difference, saving applies it
  await page.getByTestId(`company-row-${copy}`).getByTestId("configure").click();
  await page.getByTestId("settings-nav-transfer").click();
  await page.getByTestId("bundle-file").setInputFiles(zip);
  await expect(page.getByTestId("bundle-changes").locator("tbody tr")).toHaveCount(1);
  await expect(page.getByTestId("bundle-changes")).toContainText(copy);
  await page.getByTestId("bundle-save").click();
  await expect(page.getByTestId("settings-saved")).toBeVisible();
  await expect(page.getByTestId("bundle-preview")).toHaveCount(0);

  // a damaged file is refused with a reason
  const broken = info.outputPath("broken.zip");
  writeFileSync(broken, readFileSync(zip).subarray(0, 500));
  await page.getByTestId("bundle-file").setInputFiles(broken);
  await expect(page.getByTestId("bundle-issues")).toContainText("beschädigt");
  await expect(page.getByTestId("bundle-save")).toHaveCount(0);
});
