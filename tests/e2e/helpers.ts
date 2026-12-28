import { expect, type Page } from "@playwright/test";

/** German UI, a new company with the invented test chart, VAT Soll monthly (or no VAT), GoBD strict (or relaxed). Returns its name. */
export async function createCompany(page: Page, prefix = "E2E GmbH", opts: { vat?: boolean; relaxed?: boolean } = {}): Promise<string> {
  const name = `${prefix} ${Date.now()}`;
  await page.goto("/settings");
  await page.evaluate(() => localStorage.setItem("payday.language", "de"));
  await page.reload();
  await expect(page.getByTestId("new-company")).toContainText("Neue Firma");
  await page.getByTestId("new-company").click();
  await page.getByLabel(/^Firmenname/).fill(name);
  await page.getByLabel(/^Rechtsform/).selectOption("gmbh");
  await page.getByTestId("setup-next").click();
  await page.getByLabel(/^Kontenrahmen/).selectOption("testframe");
  if (opts.relaxed) await page.getByLabel(/^GoBD-Modus/).selectOption("relaxed");
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-next").click();
  if (opts.vat !== false) {
    await page.getByLabel(/^Umsatzsteuerpflichtig/).check();
    await page.getByLabel(/^Versteuerung/).selectOption("soll");
    await page.getByLabel(/^Voranmeldungszeitraum/).selectOption("monthly");
  }
  await page.getByTestId("setup-next").click();
  await page.getByTestId("setup-create").click();
  await expect(page.getByTestId("current-company")).toHaveText(name);
  return name;
}

/** Open a section of the settings for the company in use (e.g. "vat", "appearance"). */
export async function openSettings(page: Page, section: string): Promise<void> {
  await page.goto("/settings");
  await page.getByTestId(`settings-nav-${section}`).click();
  await expect(page.getByTestId(`settings-nav-${section}`)).toHaveAttribute("aria-current", "page");
}

/** Open the detailed filters ("Filter" next to search and period) if they are closed. */
export async function openFilters(page: Page): Promise<void> {
  if (!(await page.getByTestId("filter-details").isVisible())) await page.getByTestId("filter-more").click();
  await page.getByTestId("filter-details").waitFor();
}

/** Pick an option of an icon dropdown (e.g. SuSa "Konten", "Gliederung"). */
export async function choose(page: Page, testId: string, value: string): Promise<void> {
  await page.getByTestId(testId).click();
  await page.getByTestId(`${testId}-${value}`).click();
  await expect(page.getByTestId(testId)).toHaveAttribute("data-value", value);
}
