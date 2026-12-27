import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Setup wizard (A1) end to end: the real server creates the company and installs its chart.
test("a new company is set up with the wizard and selected", async ({ page }) => {
  await createCompany(page);
  await expect(page).toHaveURL(/\/$/);
});
