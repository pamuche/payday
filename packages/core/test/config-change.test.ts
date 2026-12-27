import { describe, expect, it } from "vitest";
import { parseCompanyConfig, type ConfigCatalog } from "../src/config.js";
import { checkConfigChange, configLocks, diffConfig } from "../src/config-change.js";
import { BUILTIN_MODULES } from "../src/modules.js";

// Changing a company's configuration (PLAN 3.13): preview of the differences and locked settings.

const catalog: ConfigCatalog = {
  legalForms: new Set(["gmbh"]),
  sizeClasses: new Set(["kleinst", "klein", "mittel", "gross"]),
  charts: new Set(["testframe", "skr04"]),
  taxSets: new Set(["de-ust"]),
  modules: BUILTIN_MODULES,
};
const vat2026 = { enabled: true, method: "soll", filing_period: "monthly", valid_from: "2026-01-01" };
const raw = { name: "X GmbH", legal_form: "gmbh", chart: "testframe", vat: [vat2026] };
const parse = (r: unknown) => {
  const p = parseCompanyConfig(r, catalog);
  if (!p.ok) throw new Error(JSON.stringify(p.issues));
  return p.value;
};
const paths = (before: unknown, after: unknown, facts = { currentYearClosed: false } as Parameters<typeof checkConfigChange>[2]) =>
  checkConfigChange(parse(before), parse(after), facts).map((i) => i.path);

describe("config diff", () => {
  it("lists changed, added and removed leaves with their paths", () => {
    expect(diffConfig(raw, { ...raw, name: "Y GmbH", gobd_mode: "relaxed", vat: [vat2026, { enabled: false, valid_from: "2027-01-01" }] })).toEqual([
      { path: "gobd_mode", before: undefined, after: "relaxed" },
      { path: "name", before: "X GmbH", after: "Y GmbH" },
      { path: "vat[1].enabled", before: undefined, after: false },
      { path: "vat[1].valid_from", before: undefined, after: "2027-01-01" },
    ]);
    expect(diffConfig(raw, JSON.parse(JSON.stringify(raw)))).toEqual([]);
  });
});

describe("locked settings", () => {
  it("the chart can never be exchanged", () => {
    expect(paths(raw, { ...raw, chart: "skr04" })).toEqual(["chart"]);
  });

  it("before anything is posted, fiscal year and VAT may change", () => {
    expect(paths(raw, { ...raw, fiscal_year: { start: "07-01" }, vat: [{ ...vat2026, method: "ist" }] })).toEqual([]);
  });

  it("after posting: fiscal year locked; VAT in force up to the last booking locked, a new later setting allowed", () => {
    const facts = { postedUntil: "2026-03-31", currentYearClosed: false };
    expect(paths(raw, { ...raw, fiscal_year: { start: "07-01" } }, facts)).toEqual(["fiscal_year"]);
    expect(paths(raw, { ...raw, vat: [{ ...vat2026, method: "ist" }] }, facts)).toEqual(["vat"]);
    expect(paths(raw, { ...raw, vat: [vat2026, { enabled: false, valid_from: "2026-03-01" }] }, facts)).toEqual(["vat"]);
    expect(paths(raw, { ...raw, vat: [vat2026, { enabled: false, valid_from: "2026-04-01" }] }, facts)).toEqual([]);
    expect(configLocks(parse(raw), facts).map((l) => l.path)).toEqual(["chart", "fiscal_year", "vat"]);
    expect(configLocks(parse(raw), { currentYearClosed: false }).map((l) => l.path)).toEqual(["chart"]);
  });

  it("GoBD mode: switching to relaxed is refused while the current year is closed (GobdPolicy)", () => {
    expect(paths(raw, { ...raw, gobd_mode: "relaxed" }, { currentYearClosed: true })).toEqual(["gobd_mode"]);
    expect(paths(raw, { ...raw, gobd_mode: "relaxed" }, { currentYearClosed: false })).toEqual([]);
  });

  it("a single VAT setting and a one-element list are the same; adding a second shows only the new one", () => {
    const one = { name: "X", vat: { enabled: false, valid_from: "2026-01-01" } };
    expect(diffConfig(one, { ...one, vat: [one.vat] })).toEqual([]);
    const two = diffConfig(one, { ...one, vat: [one.vat, { enabled: false, valid_from: "2027-01-01" }] });
    expect(two.map((c) => c.path)).toEqual(["vat[1].enabled", "vat[1].valid_from"]);
  });
});

describe("bank accounts with imported transactions", () => {
  const bank = { id: "gls", bank: "gls", iban: "DE89370400440532013000", account: "1", connector: "file" };
  const facts = { currentYearClosed: false, usedBanks: ["gls"] };
  const change = (banks: object[]) => paths({ ...raw, banks: [bank] }, { ...raw, banks }, facts);
  it("can't be removed, renamed or get another IBAN; the rest can change", () => {
    expect(change([])).toEqual(["banks"]);
    expect(change([{ ...bank, id: "gls2" }])).toEqual(["banks"]);
    expect(change([{ ...bank, iban: "DE02120300000000202051" }])).toEqual(["banks"]);
    expect(change([{ ...bank, account: "2" }])).toEqual([]);
  });
  it("a missing IBAN can still be added; unused accounts can go", () => {
    const without: Record<string, unknown> = { ...bank };
    delete without.iban;
    expect(paths({ ...raw, banks: [without] }, { ...raw, banks: [bank] }, facts)).toEqual([]);
    expect(paths({ ...raw, banks: [bank] }, { ...raw, banks: [] })).toEqual([]);
  });
});
