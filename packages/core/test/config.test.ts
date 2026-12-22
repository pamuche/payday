import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "yaml";
import {
  isValidIban,
  moduleEnabled,
  parseCompanyConfig,
  vatAt,
  type ConfigCatalog,
} from "../src/config.js";
import { BUILTIN_MODULES } from "../src/modules.js";

const catalog: ConfigCatalog = {
  legalForms: new Set(["gmbh"]),
  sizeClasses: new Set(["kleinst", "klein", "mittel", "gross"]),
  charts: new Set(["skr04-2026", "testframe"]),
  taxSets: new Set(["de-ust", "de-ust-custom"]),
  modules: BUILTIN_MODULES,
};
const base = {
  name: "X GmbH",
  legal_form: "gmbh",
  chart: "skr04-2026",
  vat: { enabled: false, valid_from: "2026-01-01" },
};
const issuesOf = (raw: unknown, cat: ConfigCatalog = catalog) => {
  const r = parseCompanyConfig(raw, cat);
  return r.ok ? [] : r.issues.map((i) => `${i.path}: ${i.message}`);
};

const root = new URL("../../../tests/fixtures/tenants/", import.meta.url);
const fixtures = readdirSync(root).flatMap((t) =>
  readdirSync(new URL(`${t}/companies/`, root)).map(
    (c) =>
      [
        `${t}/${c}`,
        parse(
          readFileSync(
            new URL(`${t}/companies/${c}/company.yaml`, root),
            "utf8",
          ),
        ),
      ] as const,
  ),
);

describe("fixture company configs", () => {
  it.each(fixtures)("%s is valid", (_, raw) => {
    expect(issuesOf(raw)).toEqual([]);
  });
  it("defaults: strict GoBD, German, calendar fiscal year, default modules", () => {
    const r = parseCompanyConfig(base, catalog);
    expect(r.ok && r.value).toMatchObject({
      gobdMode: "strict",
      locale: "de-DE",
      sizeClass: "auto",
      fiscalYear: { start: { month: 1, day: 1 } },
    });
    expect(r.ok && r.value.modules).toEqual({
      anlagen: { enabled: true },
      vertraege: { enabled: true },
      direktkredite: { enabled: false },
      mietverwaltung: { enabled: false },
      nebenkosten: { enabled: false },
    });
  });
});

describe("VAT settings over time", () => {
  const history = {
    ...base,
    vat: [
      { enabled: false, valid_from: "2025-01-01" },
      {
        enabled: true,
        method: "soll",
        filing_period: "monthly",
        valid_from: "2025-07-01",
      },
      {
        enabled: true,
        method: "ist",
        filing_period: "quarterly",
        valid_from: "2026-01-01",
      },
    ],
  };
  const r = parseCompanyConfig(history, catalog);
  const cfg = r.ok ? r.value : undefined;
  it.each([
    ["2024-12-31", false, undefined],
    ["2025-06-30", false, undefined],
    ["2025-07-01", true, "soll"],
    ["2026-03-31", true, "ist"],
  ])("on %s: enabled=%s method=%s", (d, enabled, method) => {
    expect(cfg).toBeDefined();
    const v = vatAt(cfg!, d);
    expect(v.enabled).toBe(enabled);
    expect(v.method).toBe(method);
  });
  it.each([
    [
      { enabled: true, valid_from: "2026-01-01" },
      /vat.method: must be soll or ist/,
    ],
    [
      {
        enabled: true,
        method: "soll",
        filing_period: "weekly",
        valid_from: "2026-01-01",
      },
      /filing_period/,
    ],
    [
      {
        enabled: true,
        method: "soll",
        filing_period: "quarterly",
        valid_from: "2026-02-01",
      },
      /first day of a quarterly VAT period/,
    ],
    [
      { enabled: false, method: "soll", valid_from: "2026-01-01" },
      /not allowed when VAT is disabled/,
    ],
    [
      {
        enabled: true,
        method: "soll",
        filing_period: "quarterly",
        dauerfristverlaengerung: true,
        sondervorauszahlung: true,
        valid_from: "2026-01-01",
      },
      /only for monthly filers/,
    ],
    [
      {
        enabled: true,
        method: "soll",
        filing_period: "monthly",
        sondervorauszahlung: true,
        valid_from: "2026-01-01",
      },
      /only with dauerfristverlaengerung/,
    ],
    [
      [
        { enabled: false, valid_from: "2026-01-01" },
        { enabled: false, valid_from: "2025-01-01" },
      ],
      /after the previous entry/,
    ],
    [
      { enabled: "yes", valid_from: "2026-01-01" },
      /enabled: must be true or false/,
    ],
    [
      {
        enabled: true,
        method: "soll",
        filing_period: "monthly",
        tax_codes: "at-ust",
        valid_from: "2026-01-01",
      },
      /vat.tax_codes: unknown tax code file at-ust/,
    ],
    [
      { enabled: false, tax_codes: "de-ust", valid_from: "2026-01-01" },
      /vat.tax_codes: not allowed when VAT is disabled/,
    ],
  ])("rejects %j", (vat, msg) => {
    expect(issuesOf({ ...base, vat }).join("\n")).toMatch(msg);
  });
  it("tax code file: de-ust by default, or another file per company and date", () => {
    const r = parseCompanyConfig(
      {
        ...base,
        vat: [
          {
            enabled: true,
            method: "soll",
            filing_period: "monthly",
            valid_from: "2025-01-01",
          },
          {
            enabled: true,
            method: "soll",
            filing_period: "monthly",
            tax_codes: "de-ust-custom",
            valid_from: "2026-01-01",
          },
        ],
      },
      catalog,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(vatAt(r.value, "2025-06-01").taxCodes).toBe("de-ust");
    expect(vatAt(r.value, "2026-06-01").taxCodes).toBe("de-ust-custom");
  });
  it("VAT is required (explicitly disabled is fine)", () => {
    const noVat: Record<string, unknown> = { ...base };
    delete noVat.vat;
    expect(issuesOf(noVat).join("\n")).toMatch(/vat: required/);
  });
});

describe("modules", () => {
  it("nebenkosten needs mietverwaltung", () => {
    expect(
      issuesOf({ ...base, modules: { nebenkosten: { enabled: true } } }),
    ).toContain("modules.nebenkosten: needs module mietverwaltung");
  });
  it("a needed module must be enabled at least as early", () => {
    const later = { mietverwaltung: { enabled: true, valid_from: "2027-01-01" } };
    expect(issuesOf({ ...base, modules: { ...later, nebenkosten: { enabled: true, valid_from: "2026-01-01" } } })).toContain(
      "modules.nebenkosten: needs module mietverwaltung, which is only enabled from 2027-01-01",
    );
    expect(issuesOf({ ...base, modules: { ...later, nebenkosten: { enabled: true } } })).toContain(
      "modules.nebenkosten: needs module mietverwaltung, which is only enabled from 2027-01-01",
    );
    expect(issuesOf({ ...base, modules: { ...later, nebenkosten: { enabled: true, valid_from: "2027-01-01" } } })).toEqual([]);
    expect(issuesOf({ ...base, modules: { mietverwaltung: { enabled: true }, nebenkosten: { enabled: true, valid_from: "2026-07-01" } } })).toEqual([]);
  });
  it("unknown modules are refused", () => {
    expect(
      issuesOf({ ...base, modules: { lohn: { enabled: true } } }),
    ).toContain("modules.lohn: unknown module");
  });
  it("a module switched on later is off before its valid_from", () => {
    const r = parseCompanyConfig(
      {
        ...base,
        modules: { direktkredite: { enabled: true, valid_from: "2026-07-01" } },
      },
      catalog,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(moduleEnabled(r.value, "direktkredite", "2026-06-30")).toBe(false);
    expect(moduleEnabled(r.value, "direktkredite", "2026-07-01")).toBe(true);
    expect(moduleEnabled(r.value, "nebenkosten")).toBe(false);
  });
});

describe("other settings", () => {
  it.each([
    [{ legal_form: "ag" }, "legal_form: unknown legal form ag"],
    [{ chart: "skr99" }, "chart: unknown chart skr99"],
    [{ size_class: "riesig" }, "size_class: unknown size class riesig"],
    [{ gobd_mode: "off" }, "gobd_mode: must be strict or relaxed"],
    [{ locale: "deutsch" }, "locale: invalid locale deutsch (supported: de-DE, en)"],
    [{ fiscal_year: { start: "1.7." } }, 'fiscal_year.start: must be "MM-DD"'],
    [
      { fiscal_year: { start: "02-29" } },
      "fiscal_year.start: day must be 1–28",
    ],
    [{ colour: "blue" }, "colour: unknown setting"],
    [{ name: "" }, "name: required text"],
  ])("%j", (patch, expected) => {
    expect(issuesOf({ ...base, ...patch })).toContain(expected);
  });
  it("banks: ids unique, IBAN checked, account must exist in the chart", () => {
    const banks = [
      { id: "a", bank: "gls", iban: "DE89370400440532013001", account: "1800" },
      { id: "a", bank: "dkb", account: "9999" },
      { id: "b", bank: "ing", account: "1800", connector: "hbci" },
    ];
    const issues = issuesOf(
      { ...base, banks },
      { ...catalog, accounts: new Set(["1800"]) },
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        "banks[0].iban: invalid IBAN",
        "banks[1].id: duplicate bank id a",
        "banks[1].account: account 9999 is not in the chart",
        "banks[2].connector: must be fints, aqbanking or file",
      ]),
    );
  });
  it("IBAN check digits", () => {
    expect(isValidIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(isValidIban("DE89370400440532013001")).toBe(false);
    expect(isValidIban("DE8937")).toBe(false);
  });
});
