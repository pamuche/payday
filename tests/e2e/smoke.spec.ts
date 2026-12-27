import { expect, test } from "@playwright/test";

test("app loads and shows the server version", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("PayDay");
  await expect(page.getByTestId("server-status")).toContainText(/verbunden|connected/);
});

test("language switch in the settings changes the texts", async ({ page }) => {
  await page.goto("/settings");
  await page.getByTestId("language").selectOption("de");
  await expect(page.getByRole("link", { name: "Buchen" })).toBeVisible();
  await page.getByTestId("language").selectOption("en");
  await expect(page.getByRole("link", { name: "Book" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("link", { name: "Book" })).toBeVisible(); // remembered
});

test("menu navigates between the screens", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /Journal/ }).click();
  await expect(page).toHaveURL(/\/journal$/);
  await expect(page.getByRole("link", { name: /Journal/ })).toHaveAttribute("aria-current", "page");
});

test("colour palette can be chosen and is remembered", async ({ page }) => {
  await page.goto("/settings");
  await page.getByTestId("palette-ozean").click();
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-palette", "ozean");
  await page.reload();
  await expect(html).toHaveAttribute("data-palette", "ozean");
  await expect(page.getByTestId("palette-ozean")).toHaveAttribute("aria-checked", "true");
});

test("dark mode can be switched in the settings and is remembered", async ({ page }) => {
  await page.goto("/settings");
  const html = page.locator("html");
  await page.getByTestId("mode").selectOption("dark");
  await expect(html).toHaveClass(/dark/);
  await page.reload();
  await expect(html).toHaveClass(/dark/);
  await page.getByTestId("mode").selectOption("light");
  await expect(html).toHaveClass(/^(?!.*dark)/);
});
