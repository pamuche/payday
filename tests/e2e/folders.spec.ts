import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { createCompany } from "./helpers.js";

// Linked files (F2a) and watched folders (F5, D6). The e2e server shares .data/e2e-files (compose.dev.yml).
const shared = fileURLToPath(new URL("../../.data/e2e-files/", import.meta.url));
const fixtures = fileURLToPath(new URL("../fixtures/", import.meta.url));
const samples = `${fixtures}tenants/demo/companies/vermoegen-gmbh/documents/`;
/** A folder of its own per test; files look a minute old, so they are taken at once. */
const folder = (name: string) => {
  const dir = `${name}-${Date.now()}`;
  mkdirSync(shared + dir, { recursive: true });
  const old = (f: string) => utimesSync(`${shared}${dir}/${f}`, Date.now() / 1000 - 60, Date.now() / 1000 - 60);
  return {
    dir,
    copy: (from: string, to: string) => (copyFileSync(from, `${shared}${dir}/${to}`), old(to)),
    write: (to: string, content: string) => (writeFileSync(`${shared}${dir}/${to}`, content), old(to)),
    move: (from: string, to: string) => renameSync(`${shared}${dir}/${from}`, `${shared}${dir}/${to}`),
    read: (f: string) => readFileSync(`${shared}${dir}/${f}`, "utf8"),
    clear: () => rmSync(shared + dir, { recursive: true, force: true }),
  };
};
const rows = (page: Page) => page.getByTestId("documents-table").locator("tbody tr");
const openFolder = (page: Page, name: string) => page.getByTestId("folder-open").filter({ hasText: `${name}/` }).click();

test("files are linked from the shared folder; a moved and a changed one are noticed and settled", async ({ page }) => {
  const f = folder("verknuepft");
  try {
    f.copy(`${samples}Rechnung SB-2024-017.pdf`, "2026-02-10 Kanzlei 1500,00.pdf");
    f.copy(`${samples}Police 2024.pdf`, "Police.pdf");
    await createCompany(page, "Ordner GmbH");
    await page.getByRole("link", { name: "Dokumente" }).click();
    await page.getByTestId("documents-view-list").click();
    await page.getByTestId("document-pick").click();
    await openFolder(page, f.dir);
    await expect(page.getByTestId("file-pick")).toHaveCount(2);
    for (const box of await page.getByTestId("file-pick").all()) await box.check();
    await page.getByTestId("file-link").click();
    await expect(page.getByTestId("documents-message")).toContainText("2 Dokument(e) verknüpft");
    await expect(rows(page)).toHaveCount(2);
    await expect(page.getByTestId("document-source").first()).toHaveText("nur verknüpft");

    f.move("Police.pdf", "Police neu.pdf");
    f.write("2026-02-10 Kanzlei 1500,00.pdf", "%PDF-1.4 neu");
    await page.getByTestId("folder-scan").click();
    await page.getByTestId("document-filter-problem").click();
    await expect(rows(page)).toHaveCount(2);

    await rows(page).filter({ hasText: "Datei fehlt" }).getByTestId("document-open").click();
    await page.getByTestId("document-find-file").click();
    await expect(page.getByTestId("documents-message")).toContainText("Police neu.pdf");
    await expect(page.getByTestId("document-view")).toBeVisible();
    await rows(page).filter({ hasText: "Datei geändert" }).getByTestId("document-open").click();
    await page.getByTestId("document-take").click();
    await expect(page.getByTestId("documents-message")).toContainText("neue Inhalt ist übernommen");
    await expect(page.getByTestId("document-source-notice")).not.toContainText("anderen Inhalt");
    expect(f.read("2026-02-10 Kanzlei 1500,00.pdf")).toBe("%PDF-1.4 neu");
  } finally {
    f.clear();
  }
});

test("a watched folder brings documents in, names what it can't take, is paused and removed", async ({ page }) => {
  const f = folder("eingang");
  try {
    f.copy(`${samples}Police 2024.pdf`, "Police.pdf");
    f.write("leer.pdf", "");
    await createCompany(page, "Eingang GmbH");
    await page.getByRole("link", { name: "Dokumente" }).click();
    await page.getByTestId("documents-view-list").click();
    await page.getByTestId("folder-add").click();
    await expect(page.getByTestId("folder-watch")).toBeDisabled();
    await openFolder(page, f.dir);
    await expect(page.getByTestId("folder-total")).toContainText("2 Dateien");
    await page.getByTestId("folder-action").selectOption("copy");
    await page.getByTestId("folder-watch").click();
    await expect(page.getByTestId("documents-message")).toContainText("1 neue Dokumente, 0 Importe, 1 Dateien nicht übernommen");
    await expect(page.getByTestId("folder-failed")).toContainText("leer.pdf: Die Datei ist leer.");
    await expect(rows(page)).toHaveCount(1);
    f.copy(`${samples}Hausverwaltung Quartal 1.pdf`, "Hausverwaltung.pdf");
    await page.getByTestId("folder-scan").click();
    await expect(rows(page)).toHaveCount(2);
    await page.getByTestId("folder-toggle").click();
    await expect(page.getByTestId("folder-list")).toContainText("angehalten");
    await page.getByTestId("folder-remove").click();
    await page.getByTestId("folder-remove-confirm").click();
    await expect(page.getByTestId("folder-list")).toHaveCount(0);
    await expect(rows(page)).toHaveCount(2);
  } finally {
    f.clear();
  }
});

test("a watched folder on the Bank screen imports statements", async ({ page }) => {
  const f = folder("auszuege");
  try {
    f.copy(`${fixtures}bank/camt053/gls-2026-01.xml`, "januar.xml");
    await createCompany(page, "Auszug GmbH");
    await page.goto("/bank");
    await page.getByTestId("folder-add").click();
    await openFolder(page, f.dir);
    await page.getByTestId("folder-watch").click();
    // no bank account is set up yet: the statement is named, nothing is lost
    await expect(page.getByTestId("folder-failed")).toContainText("januar.xml");
    await expect(page.getByTestId("folder-retry")).toBeVisible();
  } finally {
    f.clear();
  }
});
