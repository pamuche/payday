import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { unzip } from "../../packages/bank/src/zip.js";
import { createCompany, openFilters } from "./helpers.js";

// Belege (F1, F2, F2d, F2e): add files, link them to bookings from both sides, export a period.

const pdf = readFileSync(new URL("../fixtures/tenants/demo/companies/vermoegen-gmbh/documents/Rechnung SB-2024-017.pdf", import.meta.url));
const png = readFileSync(new URL("../fixtures/tenants/demo/companies/vermoegen-gmbh/documents/Quittung 23,80.png", import.meta.url));

async function book(page: Page, date: string, amount: string, text: string) {
  await page.getByRole("link", { name: "Buchen" }).click();
  await page.getByTestId("mode-simple").click();
  await page.getByTestId("direction-out").click();
  await page.getByTestId("book-date").fill(date);
  await page.getByTestId("book-amount").fill(amount);
  await page.getByTestId("book-counter").fill("zins");
  await page.getByRole("option", { name: /590\s*Zinsen/ }).click();
  await page.getByTestId("book-text").fill(text);
  await expect(page.getByTestId("book-preview")).toContainText(amount);
  await page.getByTestId("book-post").click();
  await expect(page.getByTestId("book-amount")).toHaveValue("");
}
const documents = (page: Page) => page.getByRole("link", { name: "Belege" }).click();
const rows = (page: Page) => page.getByTestId("documents-table").locator("tbody tr");

test("a document is added, linked to the proposed booking, found, and exported with its index", async ({ page }) => {
  await createCompany(page, "Belege GmbH");
  await book(page, "2026-02-15", "1.500,00", "Rechnung Kanzlei");
  await documents(page);
  await expect(page.getByTestId("documents-empty")).toBeVisible();

  // the name gives date and amount, the amount gives the booking
  await page.getByTestId("document-file").setInputFiles({ name: "2026-02-10 Kanzlei 1500,00.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByTestId("documents-message")).toContainText("1 Beleg(e) hinzugefügt");
  await expect(page.getByTestId("document-date")).toHaveValue("10.02.2026");
  await expect(page.getByTestId("document-amount")).toHaveValue("1.500,00");
  await expect(page.getByTestId("document-view")).toBeVisible();
  await expect(page.getByTestId("document-proposal")).toContainText("Rechnung Kanzlei");
  await page.getByTestId("document-link").click();
  await expect(page.getByTestId("document-booking")).toContainText("2026/1");
  await expect(page.getByTestId("document-delete")).toHaveCount(0); // linked: kept
  await page.getByTestId("document-number").fill("R-77");
  await page.getByTestId("document-save").click();
  await expect(page.getByTestId("documents-message")).toContainText("Beleg gespeichert");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("document-drawer")).toHaveCount(0);

  // two at once: one is new, one is known already
  await page.getByTestId("document-file").setInputFiles([
    { name: "Quittung.png", mimeType: "image/png", buffer: png },
    { name: "noch einmal.pdf", mimeType: "application/pdf", buffer: pdf },
  ]);
  await expect(page.getByTestId("documents-message")).toContainText("Schon im Archiv: 2026-02-10 Kanzlei 1500,00.pdf");
  await expect(rows(page)).toHaveCount(2);
  await page.getByTestId("document-search").fill("r-77");
  await expect(rows(page)).toHaveCount(1);
  await page.getByTestId("document-search").fill("");
  await page.getByTestId("document-filter-open").click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("Quittung.png");

  // export: by booking date only the linked one
  await expect(page.getByTestId("export-count")).toHaveText("1 Beleg");
  const download = page.waitForEvent("download");
  await page.getByTestId("export-run").click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Belege_2026-01-01_2026-12-31.zip");
  const files = unzip(readFileSync(await file.path()));
  expect(files.map((f) => f.name)).toEqual(["2026-02-15_1_2026-02-10-Kanzlei-1500,00_1500,00.pdf", "index.csv"]);
  expect(Buffer.from(files[1]!.data).toString("utf8")).toContain(";R-77;");

  // the one without a booking can be deleted
  await rows(page).getByTestId("document-open").click();
  await expect(page.getByTestId("document-view")).toHaveAttribute("alt", "Quittung.png");
  await page.getByTestId("document-delete").click();
  await page.getByTestId("document-delete-confirm").click();
  await expect(page.getByTestId("documents-message")).toContainText("Quittung.png gelöscht");
});

test("a file is attached in the booking drawer; the journal finds bookings without a document", async ({ page }) => {
  await createCompany(page, "Anhang GmbH");
  await book(page, "2026-01-10", "50,00", "Mit Beleg");
  await book(page, "2026-01-11", "60,00", "Offen");
  await page.getByRole("link", { name: "Journal" }).click();
  const entries = page.getByTestId("journal-table").locator("tbody tr[data-testid^='row-']");
  await expect(entries).toHaveCount(2);
  const row = entries.filter({ hasText: "Mit Beleg" });
  await row.hover();
  await row.getByTestId("row-open").click();
  await expect(page.getByTestId("entry-documents")).toContainText("Kein Beleg");
  await page.getByTestId("entry-document-file").setInputFiles({ name: "beleg.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByTestId("entry-document")).toHaveText("beleg.pdf");
  await page.getByTestId("drawer-close").click();
  await expect(row.getByTestId("entry-documents-count")).toHaveText("1");
  await openFilters(page);
  await page.getByTestId("filter-without-document").check();
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText("Offen");
});
