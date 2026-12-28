import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { unzip } from "../../packages/bank/src/zip.js";
import { createCompany, openFilters } from "./helpers.js";

// Documents (F1, F2, F2d, F2e, F2g): add files, link them to bookings from both sides, arrange them, export a period.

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
const documents = (page: Page) => page.getByRole("link", { name: "Dokumente" }).click();
const rows = (page: Page) => page.getByTestId("documents-table").locator("tbody tr");

test("a document is added, linked to the proposed booking, found, and exported with its index", async ({ page }) => {
  await createCompany(page, "Dokumente GmbH");
  await book(page, "2026-02-15", "1.500,00", "Rechnung Kanzlei");
  await documents(page);
  await expect(page.getByTestId("documents-empty")).toBeVisible();
  await page.getByTestId("documents-view-list").click();

  // the name gives date and amount, the amount gives the booking
  await page.getByTestId("document-file").setInputFiles({ name: "2026-02-10 Kanzlei 1500,00.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByTestId("documents-message")).toContainText("1 Dokument(e) hinzugefügt");
  await expect(page.getByTestId("document-date")).toHaveValue("10.02.2026");
  await expect(page.getByTestId("document-amount")).toHaveValue("1.500,00");
  await expect(page.getByTestId("document-view")).toBeVisible();
  await expect(page.getByTestId("document-proposal")).toContainText("Rechnung Kanzlei");
  await page.getByTestId("document-link").click();
  await expect(page.getByTestId("document-booking")).toContainText("2026/1");
  await expect(page.getByTestId("document-delete")).toHaveCount(0); // linked: kept
  await page.getByTestId("document-number").fill("R-77");
  await page.getByTestId("document-save").click();
  await expect(page.getByTestId("documents-message")).toContainText("Dokument gespeichert");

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
  await expect(page.getByTestId("export-count")).toHaveText("1 Dokument");
  const download = page.waitForEvent("download");
  await page.getByTestId("export-run").click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Dokumente_2026-01-01_2026-12-31.zip");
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
  await expect(page.getByTestId("entry-documents")).toContainText("Kein Dokument");
  await page.getByTestId("entry-document-file").setInputFiles({ name: "beleg.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByTestId("entry-document")).toHaveText("beleg.pdf");
  await page.getByTestId("drawer-close").click();
  await expect(row.getByTestId("entry-documents-count")).toHaveText("1");
  // the count opens the booking; the Kontoblatt has it too
  await row.getByTestId("entry-documents-count").click();
  await expect(page.getByTestId("entry-document")).toHaveText("beleg.pdf");
  await page.getByTestId("drawer-close").click();
  await page.goto("/accounts?account=590");
  await expect(page.getByTestId("ledger-table").getByTestId("entry-documents-count")).toHaveText("1");
  await page.getByRole("link", { name: "Journal" }).click();
  await openFilters(page);
  await page.getByTestId("filter-without-document").check();
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText("Offen");
});

async function contact(page: Page, name: string, address: string) {
  await page.getByTestId("partner-add").click();
  await page.getByTestId("partner-name").fill(name);
  await page.getByTestId("partner-address").fill(address);
  await page.getByTestId("partner-create").click();
  await expect(page.getByText(name).first()).toBeVisible();
}

test("documents are arranged in folders; name, folder and addresses are changed in the details", async ({ page }) => {
  await createCompany(page, "Ablage GmbH");
  await page.goto("/partners");
  await contact(page, "Kanzlei Nord", "Hafenweg 1, 20457 Hamburg");
  await contact(page, "Notariat Süd", "Am Markt 2, 80331 München");
  await documents(page);
  const tree = page.getByTestId("document-tree");
  const folder = async (name: string) => {
    await page.getByTestId("folder-new").click();
    await page.getByTestId("folder-name").fill(name);
    await page.getByTestId("folder-create").click();
    await expect(page.getByTestId("folder-rename")).toHaveValue(name);
  };
  await folder("Verträge");
  await folder("Miete"); // into the chosen folder
  await expect(tree.getByRole("treeitem", { name: /Miete/ })).toHaveAttribute("aria-level", "2");
  await expect(page.getByTestId("upload-folder")).toContainText("Miete");
  await page.getByTestId("tree-root").click();
  await page.getByTestId("document-file").setInputFiles({ name: "scan0001.pdf", mimeType: "application/pdf", buffer: pdf });
  const doc = tree.getByTestId("tree-document");
  await expect(doc).toHaveAttribute("aria-level", "1");
  await expect(page.getByTestId("document-view")).toBeVisible();

  // by mouse into a folder, by the details into another one
  await doc.dragTo(tree.getByTestId("tree-folder").filter({ hasText: "Verträge" }));
  await expect(doc).toHaveAttribute("aria-level", "2");
  await page.getByTestId("document-title").fill("Mietvertrag Halle");
  await page.getByTestId("document-date").fill("01.02.2026");
  await page.getByTestId("document-folder").selectOption({ label: "Verträge / Miete" });
  await page.getByTestId("document-partner").fill("Kanzlei");
  await page.getByRole("option", { name: /Kanzlei Nord/ }).click();
  await page.getByTestId("document-add-address").fill("Notar");
  await page.getByRole("option", { name: /Notariat Süd/ }).click();
  await expect(page.getByTestId("document-address")).toHaveCount(2);
  await expect(page.getByTestId("document-address").last()).toContainText("80331 München");
  await page.getByTestId("document-save").click();
  await expect(page.getByTestId("documents-message")).toContainText("Dokument gespeichert");

  // a search opens the way to its hits, also by a connected address
  await page.getByTestId("document-search").fill("notariat");
  await expect(doc).toContainText("Mietvertrag Halle");
  await expect(doc).toHaveAttribute("aria-level", "3");
  await page.getByTestId("document-search").fill("");
  await page.reload();
  await expect(page.getByTestId("document-title")).toHaveValue("Mietvertrag Halle");

  // keyboard: close and open a folder; removing one keeps its content
  const top = tree.getByTestId("tree-folder").first();
  await top.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(tree.getByRole("treeitem")).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.getByTestId("folder-delete").click();
  await expect(page.getByTestId("documents-message")).toContainText("Verträge entfernt");
  await expect(tree.getByTestId("tree-folder")).toHaveText(/Miete/);
  await expect(tree.getByTestId("tree-folder")).toHaveAttribute("aria-level", "1");
});

test("the panes are moved, resized and hidden, and stay so after a reload", async ({ page }) => {
  await createCompany(page, "Bereiche GmbH");
  await documents(page);
  const headers = page.getByTestId("document-panes").locator("h3");
  await expect(headers).toHaveText(["Ablage", "Vorschau", "Angaben"]);
  await page.getByTestId("pane-header-details").locator("h3").dragTo(page.getByTestId("pane-tree"));
  await expect(headers).toHaveText(["Angaben", "Ablage", "Vorschau"]);
  await page.getByTestId("pane-right-details").click();
  await expect(headers).toHaveText(["Ablage", "Angaben", "Vorschau"]);
  const width = async () => (await page.getByTestId("pane-tree").boundingBox())!.width;
  const before = await width();
  const border = (await page.getByTestId("pane-border-tree").boundingBox())!;
  await page.mouse.move(border.x + border.width / 2, border.y + border.height / 2);
  await page.mouse.down();
  await page.mouse.move(border.x + border.width / 2 + 80, border.y + border.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(width).toBeGreaterThan(before + 50);
  await page.getByTestId("pane-hide-preview").click();
  await page.reload();
  await expect(headers).toHaveText(["Ablage", "Angaben"]);
  await page.getByTestId("pane-reset").click();
  await expect(headers).toHaveText(["Ablage", "Vorschau", "Angaben"]);
});
