import { expect, test } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Work-area tabs and the standard / personal menu (C19).
async function book(page: import("@playwright/test").Page, search: string, option: RegExp, amount: string) {
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill("2026-01-15");
  await page.getByTestId("book-amount").fill(amount);
  await page.getByTestId("book-counter").fill(search);
  await page.getByRole("option", { name: option }).click();
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-done")).toBeVisible();
}

test("several Kontoblätter in tabs, each with its own state, restored after reload", async ({ page }) => {
  await createCompany(page, "Tab GmbH");
  await book(page, "zins", /590\s*Zinsen/, "40,00");

  await page.getByRole("link", { name: "SuSa" }).click();
  await page.getByTestId("susa-tab-590").click(); // Kontoblatt 590 in a new tab
  await expect(page.getByTestId("tab-1")).toContainText("590");
  await expect(page.getByTestId("tab-1").getByRole("tab")).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/account=590/);

  await page.getByTestId("tab-0").getByRole("tab").click(); // back to the SuSa
  await expect(page).toHaveURL(/trial-balance/);
  await page.getByTestId("susa-tab-100").click();
  await expect(page.getByTestId("tab-1")).toContainText("100"); // opened next to the SuSa
  await expect(page.getByTestId("tab-2")).toContainText("590");

  // a new tab opens next to the active one: SuSa, 100, Journal, 590
  await page.getByTestId("tab-new").click();
  await page.getByRole("link", { name: "Journal" }).click();
  await page.getByTestId("filter-text").fill("zins");
  await expect(page.getByTestId("tab-3")).toContainText("590");
  await page.getByTestId("tab-3").getByRole("tab").click();
  await expect(page).toHaveURL(/account=590/);
  await page.getByTestId("tab-2").getByRole("tab").click();
  await expect(page.getByTestId("filter-text")).toHaveValue("zins"); // journal filter kept per tab

  // rename by double-click, move with Alt+←
  await page.getByTestId("tab-3").getByRole("tab").dblclick();
  await page.getByTestId("tab-rename").fill("Zinsen");
  await page.getByTestId("tab-rename").press("Enter");
  await expect(page.getByTestId("tab-3")).toContainText("Zinsen");
  await page.getByTestId("tab-3").getByRole("tab").press("Alt+ArrowLeft");
  await expect(page.getByTestId("tab-2")).toContainText("Zinsen");
  await expect(page.getByTestId("tab-3")).toContainText("Journal");

  await page.getByTestId("tab-3").getByRole("tab").click();
  await page.reload();
  await expect(page.getByTestId("tab-2")).toContainText("Zinsen");
  await expect(page.getByTestId("tab-3").getByRole("tab")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("filter-text")).toHaveValue("zins");

  // close: the right neighbour becomes active; the last tab can't be closed
  await page.getByTestId("tab-close-3").click();
  await expect(page.getByRole("tab")).toHaveCount(3);
  for (let i = 0; i < 2; i++) await page.getByTestId("tab-close-0").click();
  await expect(page.getByRole("tab")).toHaveCount(1);
  await expect(page.getByTestId("tab-close-0")).toHaveCount(0);
});

test("personal menu: add screens and the current view, order, remove; switch back to standard", async ({ page }) => {
  await createCompany(page, "Menü GmbH");
  await page.getByRole("link", { name: "SuSa" }).click();
  await page.getByTestId("menu-personal").click();
  await expect(page.getByTestId("menu-personal-list")).toContainText("Noch leer");
  await page.getByTestId("menu-edit").click();
  await page.getByTestId("menu-add-screen").selectOption({ label: "Journal" });
  await page.getByTestId("menu-add-current").click(); // the SuSa with its period
  await expect(page.getByTestId("menu-item-0")).toHaveText("Journal");
  await expect(page.getByTestId("menu-item-1")).toHaveText("SuSa");
  await page.getByRole("button", { name: "SuSa nach oben" }).click();
  await expect(page.getByTestId("menu-item-0")).toHaveText("SuSa");
  await page.getByTestId("menu-edit").click(); // done

  await page.getByTestId("menu-item-1").click();
  await expect(page).toHaveURL(/journal/);
  await expect(page.getByTestId("menu-item-1")).toHaveAttribute("aria-current", "page");

  await page.reload();
  await expect(page.getByTestId("menu-personal")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("menu-edit").click();
  await page.getByTestId("menu-remove-1").click();
  await expect(page.getByTestId("menu-personal-list").getByRole("link")).toHaveCount(1);

  await page.getByTestId("menu-standard").click();
  await expect(page.getByRole("link", { name: "Geschäftspartner" })).toBeVisible();
});
