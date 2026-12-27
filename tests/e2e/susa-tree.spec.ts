import { expect, test } from "@playwright/test";
import { createCompany, choose } from "./helpers.js";

// SuSa: all accounts of the chart as a tree (groups from the chart data), an own account added
// from the SuSa, account colours on SuSa, journal and Kontoblatt rows (B2).
test("SuSa tree of all accounts, add an account, colour it", async ({ page }) => {
  await createCompany(page, "Baum GmbH");
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill("2026-01-15");
  await page.getByTestId("book-amount").fill("40,00");
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toBeVisible();

  await page.getByRole("link", { name: "SuSa" }).click();
  await expect(page.getByTestId("susa-101")).toHaveCount(0); // flat: only accounts with bookings
  await choose(page, "susa-accounts", "all");
  await expect(page.getByTestId("susa-101")).toContainText("Zweitkonto"); // flat list of all accounts, with zeros
  await expect(page.getByTestId("susa-140")).toHaveCount(0); // inactive accounts only on request
  await choose(page, "susa-accounts", "inactive");
  await expect(page.getByTestId("susa-140")).toContainText("inaktiv");
  await choose(page, "susa-accounts", "all");
  await choose(page, "susa-structure", "numbers");
  await expect(page.getByTestId("susa-group-1")).toContainText("Aktiva");
  await expect(page.getByTestId("susa-101")).toContainText("Zweitkonto"); // every account, with zeros
  await expect(page.getByTestId("susa-group-5")).toContainText("40,00");
  await page.getByTestId("susa-group-1").click(); // collapse
  await expect(page.getByTestId("susa-101")).toHaveCount(0);
  await page.getByTestId("susa-group-1").click();

  await page.getByTestId("susa-add-account").click();
  await page.getByTestId("acc-number").fill("532");
  await page.getByTestId("acc-name").fill("Eigene Werbung");
  await page.getByTestId("acc-position").selectOption("guv.6");
  await page.getByTestId("acc-color-blue").click();
  await page.getByTestId("acc-check").click();
  await page.getByTestId("acc-save").click();
  await expect(page.getByTestId("susa-added")).toContainText("532");
  const own = page.getByTestId("susa-532");
  await expect(own).toContainText("Eigene Werbung");
  await expect(own).toHaveAttribute("style", /mark-blue/);

  // both filters are remembered (per tab)
  await page.reload();
  await expect(page.getByTestId("susa-structure")).toHaveAttribute("data-value", "numbers");
  await expect(page.getByTestId("susa-accounts")).toHaveAttribute("data-value", "all");

  // second structure: Bilanz / GuV positions (HGB § 266 / § 275), remembered
  await choose(page, "susa-structure", "positions");
  await expect(page.getByTestId("susa-group-aktiva")).toContainText("Bilanz – Aktiva");
  await expect(page.getByTestId("susa-group-guv.6")).toContainText("6. Sonstige Aufwendungen");
  await expect(page.getByTestId("susa-group-guv.6")).toContainText("40,00");
  await expect(page.getByTestId("susa-590")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("susa-structure")).toHaveAttribute("data-value", "positions");

  // third structure: EÜR lines from the chart's euer-map.yaml; "with a balance" filters inside it
  await choose(page, "susa-structure", "euer");
  await expect(page.getByTestId("susa-group-ausgaben")).toContainText("EÜR – Betriebsausgaben");
  await expect(page.getByTestId("susa-group-euer.a.zinsen")).toContainText("40,00");
  await expect(page.getByTestId("susa-101")).toBeVisible(); // "all": money accounts under "Ohne Zuordnung"
  await choose(page, "susa-accounts", "balance");
  await expect(page.getByTestId("susa-101")).toHaveCount(0);
  await expect(page.getByTestId("susa-590")).toBeVisible();

  // a second SuSa tab with another grouping; each tab keeps its own
  await page.getByTestId("tab-duplicate").click();
  await expect(page.getByTestId("susa-structure")).toHaveAttribute("data-value", "euer");
  await choose(page, "susa-structure", "positions");
  await page.getByTestId("tab-0").getByRole("tab").click();
  await expect(page.getByTestId("susa-structure")).toHaveAttribute("data-value", "euer");
  await page.getByTestId("tab-1").getByRole("tab").click();
  await expect(page.getByTestId("susa-structure")).toHaveAttribute("data-value", "positions");
  await choose(page, "susa-structure", "numbers");

  // colour 590 in the chart: the SuSa row is tinted; in the journal only 590's own account line
  await page.goto("/chart");
  await page.getByTestId("chart-edit-590").click();
  await page.getByTestId("acc-color-orange").click();
  await page.getByTestId("acc-check").click();
  await page.getByTestId("acc-save").click();
  await expect(page.getByTestId("chart-row-590")).toHaveAttribute("style", /mark-orange/);
  await page.getByRole("link", { name: "Journal" }).click();
  const row = page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']").first();
  await expect(row).not.toHaveAttribute("style", /mark-/);
  await row.click(); // unfold the accounts
  const lines = page.getByTestId("account-line");
  await expect(lines.filter({ hasText: "590" })).toHaveAttribute("style", /mark-orange/);
  await expect(lines.filter({ hasNotText: "590" }).first()).not.toHaveAttribute("style", /mark-/);
  // the Kontoblatt's title is the account, its header in the account's colour
  await page.goto("/accounts?account=590");
  await expect(page.getByTestId("ledger-title")).toContainText("590");
  await expect(page.getByTestId("panel-header")).toHaveAttribute("style", /mark-orange/);
});
