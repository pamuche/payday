import { expect, test } from "@playwright/test";

test("app loads and shows the server version", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("PayDay");
  await expect(page.getByTestId("server-status")).toContainText(/verbunden|connected/);
});

test("language switch changes the texts", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("language").selectOption("de");
  await expect(page.getByRole("button", { name: "Buchungen" })).toBeVisible();
  await page.getByTestId("language").selectOption("en");
  await expect(page.getByRole("button", { name: "Bookings" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Bookings" })).toBeVisible(); // remembered
});

test("dark mode can be switched and is remembered", async ({ page }) => {
  await page.goto("/");
  const html = page.locator("html");
  const wasDark = ((await html.getAttribute("class")) ?? "").includes("dark");
  await page.getByTestId("dark-toggle").click();
  await expect(html).toHaveClass(wasDark ? /^(?!.*dark)/ : /dark/);
  await page.reload();
  await expect(html).toHaveClass(wasDark ? /^(?!.*dark)/ : /dark/);
});
