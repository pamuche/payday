import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Overview (L2, L3, L5 first version): bank balances and liquidity, Umsatz/Kosten/Ergebnis of the
// year and month to date, a month chart, open drafts and the latest bookings.
test("overview: balances, result, drafts and latest bookings", async ({ page }) => {
  const today = new Date().toISOString().slice(0, 10);
  await createCompany(page, "Übersicht GmbH");

  const book = async (dir: "in" | "out", amount: string, account: RegExp, search: string, text: string, draft = false) => {
    await page.getByRole("link", { name: "Buchen" }).click();
    await page.getByTestId(`direction-${dir}`).click();
    await page.getByTestId("book-date").fill(today);
    await page.getByTestId("book-amount").fill(amount);
    await page.getByTestId("book-counter").fill(search);
    await page.getByRole("option", { name: account }).click();
    await page.getByTestId("book-text").fill(text);
    await page.getByTestId(draft ? "book-draft" : "book-post").click();
    await expect(page.getByTestId(draft ? "book-draft-done" : "book-done")).toBeVisible();
  };
  await book("in", "238,00", /402\s*Umsatz ohne Steuer/, "402", "Verkauf");
  await book("out", "38,00", /590\s*Zinsen/, "zins", "Kontoführung");
  await book("out", "5,00", /590\s*Zinsen/, "zins", "Entwurf", true);

  await page.getByRole("link", { name: "Übersicht" }).click();
  await expect(page.getByTestId("dashboard-revenue")).toContainText("238,00");
  await expect(page.getByTestId("dashboard-expense")).toContainText("38,00");
  await expect(page.getByTestId("dashboard-result")).toContainText("200,00");
  await expect(page.getByTestId("dashboard-month-result")).toContainText("200,00");
  await expect(page.getByTestId("dashboard-liquidity")).toContainText("200,00");
  await expect(page.getByTestId("dashboard-banks")).toContainText("Girokonto");
  await expect(page.getByTestId("dashboard-drafts")).toContainText("1 Entwurf");
  await expect(page.getByTestId("dashboard-latest")).toContainText("Verkauf");
  await expect(page.getByTestId("dashboard-latest")).toContainText("Kontoführung");
  await expect(page.getByTestId("dashboard-months")).toBeVisible();
});
