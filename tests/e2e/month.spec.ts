import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { createCompany } from "./helpers.js";

// M2 exit criterion: the January fixture (30 bookings) entered through the expert booking
// dialog gives the expected SuSa (tests/fixtures/expected/monat-gmbh, calculated outside PayDay).
const root = new URL("../fixtures/", import.meta.url);
const rows = (path: string) =>
  readFileSync(new URL(path, root), "utf8").trim().split(/\r?\n/).slice(1).map((l) => l.split(";"));
const bookings = rows("tenants/demo/companies/monat-gmbh/bookings-2026-01.csv");
const expected = rows("expected/monat-gmbh/susa-2026-01.csv");
const euro = (cents: string) => {
  const n = BigInt(cents);
  const a = n < 0n ? -n : n;
  return `${(a / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${(a % 100n).toString().padStart(2, "0")}`;
};

async function account(page: Page, row: number, number: string) {
  await page.getByTestId(`row-${row}-account`).fill(number);
  await page.getByRole("option", { name: new RegExp(`^${number}\\s`) }).click();
}

test("January fixture: 30 bookings in expert mode give the expected SuSa", async ({ page }) => {
  test.setTimeout(180_000);
  await createCompany(page, "Monat GmbH");
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("mode-expert").click();
  for (const [nr, date, text, debit, credit, gross, tax] of bookings) {
    await page.getByTestId("expert-date").fill(date!);
    await page.getByTestId("expert-text").fill(text!);
    await account(page, 0, debit!);
    await page.getByTestId("row-0-debit").fill(gross!);
    await account(page, 1, credit!);
    await page.getByTestId("row-1-credit").fill(gross!);
    if (tax) {
      // The tax goes on the P&L side; accounts with their own code show it automatically.
      const row = tax.startsWith("V") ? 0 : 1;
      const select = page.getByTestId(`row-${row}-tax`);
      if ((await select.count()) > 0) await select.selectOption(tax);
      else await expect(page.getByTestId(`row-${row}`)).toContainText(tax);
    }
    await page.getByTestId("expert-post").click();
    await expect(page.getByTestId("expert-done")).toContainText(`2026/${nr}`);
    await expect(page.getByTestId("row-0-debit")).toHaveValue("");
  }

  await page.goto("/trial-balance?from=2026-01-01&to=2026-01-31");
  for (const [acc, , , debit, credit, closing] of expected.filter((r) => r[0] !== "total")) {
    const row = page.getByTestId(`susa-${acc}`);
    await expect(row, acc).toContainText(euro(debit!));
    await expect(row, acc).toContainText(euro(credit!));
    await expect(row, acc).toContainText(euro(closing!));
  }
  const total = expected.find((r) => r[0] === "total")!;
  await expect(page.getByTestId("susa-totals")).toContainText(euro(total[3]!));
});
