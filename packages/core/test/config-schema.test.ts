import { describe, expect, it } from "vitest";
import {
  APPEARANCE_VALUES,
  COMPANY_CONFIG_KEYS,
  NESTED_CONFIG_KEYS,
  parseCompanyConfig,
  type ConfigCatalog,
} from "../src/config.js";
import { COMPANY_SETTINGS, type SettingField } from "../src/config-schema.js";
import { BUILTIN_MODULES } from "../src/modules.js";

// The settings screens are generated from COMPANY_SETTINGS; the file import uses
// parseCompanyConfig. These tests keep both in step (PLAN 3.13).

const catalog: ConfigCatalog = {
  legalForms: new Set(["gmbh"]),
  sizeClasses: new Set(["kleinst", "klein", "mittel", "gross"]),
  charts: new Set(["testframe"]),
  taxSets: new Set(["de-ust"]),
  modules: BUILTIN_MODULES,
};
const vatOn = {
  enabled: true,
  method: "soll",
  filing_period: "monthly",
  valid_from: "2026-01-01",
};
const base = {
  name: "X GmbH",
  legal_form: "gmbh",
  chart: "testframe",
  vat: vatOn,
};
const issues = (raw: unknown) => {
  const r = parseCompanyConfig(raw, catalog);
  return r.ok ? [] : r.issues.map((i) => i.path);
};

const field = (fields: readonly SettingField[], key: string) =>
  fields.find((f) => f.key === key)!;
const children = (f: SettingField): readonly SettingField[] =>
  f.type.kind === "group"
    ? f.type.fields
    : f.type.kind === "list"
      ? f.type.item
      : f.type.kind === "map"
        ? f.type.value
        : [];
function walk(
  fields: readonly SettingField[],
  fn: (f: SettingField, path: string) => void,
  prefix = "",
): void {
  for (const f of fields) {
    fn(f, prefix + f.key);
    walk(children(f), fn, `${prefix}${f.key}.`);
  }
}

describe("settings schema matches the config parser", () => {
  it("same top-level keys", () => {
    expect(COMPANY_SETTINGS.map((f) => f.key).sort()).toEqual(
      [...COMPANY_CONFIG_KEYS].sort(),
    );
  });
  it.each([
    [
      "fiscal_year",
      () => children(field(COMPANY_SETTINGS, "fiscal_year")),
      NESTED_CONFIG_KEYS.fiscal_year,
    ],
    [
      "fiscal_year.first_year",
      () =>
        children(
          field(children(field(COMPANY_SETTINGS, "fiscal_year")), "first_year"),
        ),
      NESTED_CONFIG_KEYS.first_year,
    ],
    [
      "vat",
      () => children(field(COMPANY_SETTINGS, "vat")),
      NESTED_CONFIG_KEYS.vat,
    ],
    [
      "vat.features",
      () =>
        children(field(children(field(COMPANY_SETTINGS, "vat")), "features")),
      NESTED_CONFIG_KEYS.features,
    ],
    [
      "modules.*",
      () => children(field(COMPANY_SETTINGS, "modules")),
      NESTED_CONFIG_KEYS.module,
    ],
    [
      "banks[]",
      () => children(field(COMPANY_SETTINGS, "banks")),
      NESTED_CONFIG_KEYS.bank,
    ],
    [
      "banks[].sync",
      () => children(field(children(field(COMPANY_SETTINGS, "banks")), "sync")),
      NESTED_CONFIG_KEYS.sync,
    ],
    [
      "categories[]",
      () => children(field(COMPANY_SETTINGS, "categories")),
      NESTED_CONFIG_KEYS.category,
    ],
    [
      "appearance",
      () => children(field(COMPANY_SETTINGS, "appearance")),
      NESTED_CONFIG_KEYS.appearance,
    ],
  ] as const)("same keys in %s", (_, fields, keys) => {
    expect(
      fields()
        .map((f) => f.key)
        .sort(),
    ).toEqual([...keys].sort());
  });

  it("unknown keys are refused at every level", () => {
    expect(issues({ ...base, colour: 1 })).toContain("colour");
    expect(issues({ ...base, appearance: { colour: "red" } })).toContain("appearance.colour");
    expect(issues({ ...base, appearance: "dark" })).toContain("appearance");
    expect(
      issues({ ...base, vat: { ...vatOn, filing_periode: "monthly" } }),
    ).toContain("vat.filing_periode");
    expect(
      issues({ ...base, vat: { ...vatOn, features: { oss: true, x: 1 } } }),
    ).toContain("vat.features.x");
    expect(
      issues({ ...base, fiscal_year: { start: "01-01", begin: "x" } }),
    ).toContain("fiscal_year.begin");
    expect(
      issues({ ...base, modules: { anlagen: { enabled: true, colour: 1 } } }),
    ).toContain("modules.anlagen.colour");
    expect(
      issues({
        ...base,
        banks: [{ id: "a", bank: "gls", account: "100", pin: "1234" }],
      }),
    ).toContain("banks[0].pin");
  });

  it("every enum value in the schema is accepted, anything else refused", () => {
    const cases: [string, readonly string[], (v: string) => unknown][] = [
      ["gobd_mode", ["strict", "relaxed"], (v) => ({ ...base, gobd_mode: v })],
      ["locale", ["de-DE", "en"], (v) => ({ ...base, locale: v })],
      [
        "report_locale",
        ["de-DE", "en"],
        (v) => ({ ...base, report_locale: v }),
      ],
      ...Object.entries(APPEARANCE_VALUES).map(
        ([k, values]): [string, readonly string[], (v: string) => unknown] => [
          `appearance.${k}`,
          values,
          (v) => ({ ...base, appearance: { [k]: v } }),
        ],
      ),
      [
        "vat.method",
        ["soll", "ist"],
        (v) => ({ ...base, vat: { ...vatOn, method: v } }),
      ],
      [
        "vat.filing_period",
        ["monthly", "quarterly", "yearly"],
        (v) => ({ ...base, vat: { ...vatOn, filing_period: v } }),
      ],
      [
        "banks[0].connector",
        ["fints", "aqbanking", "file"],
        (v) => ({
          ...base,
          banks: [{ id: "a", bank: "gls", account: "100", connector: v }],
        }),
      ],
    ];
    walk(COMPANY_SETTINGS, (f, path) => {
      if (f.type.kind !== "enum") return;
      const c = cases.find(
        ([p]) => p.replace("[0]", "") === path.replace("banks.", "banks."),
      );
      expect(c, `test case for enum ${path}`).toBeDefined();
      expect([...f.type.values].sort(), path).toEqual([...c![1]].sort());
      for (const v of f.type.values)
        expect(issues(c![2](v)), `${path}=${v}`).toEqual([]);
      expect(issues(c![2]("nonsense")), path).toContain(c![0]);
    });
  });

  it("defaults in the schema are the parser's defaults", () => {
    const r = parseCompanyConfig(base, catalog);
    if (!r.ok) throw new Error();
    const c = r.value;
    expect(field(COMPANY_SETTINGS, "gobd_mode").default).toBe(c.gobdMode);
    expect(field(COMPANY_SETTINGS, "locale").default).toBe(c.locale);
    expect(field(COMPANY_SETTINGS, "report_locale").default).toBe(
      c.reportLocale,
    );
    expect(field(COMPANY_SETTINGS, "size_class").default).toBe(c.sizeClass);
    expect(
      field(children(field(COMPANY_SETTINGS, "fiscal_year")), "start").default,
    ).toBe("01-01");
    expect(c.fiscalYear.start).toEqual({ month: 1, day: 1 });
    expect(
      field(children(field(COMPANY_SETTINGS, "vat")), "tax_codes").default,
    ).toBe(c.vat[0]!.taxCodes);
  });

  it("required top-level settings are refused when missing", () => {
    for (const f of COMPANY_SETTINGS.filter((x) => x.required)) {
      const raw: Record<string, unknown> = { ...base };
      delete raw[f.key];
      expect(issues(raw), f.key).toContain(f.key);
    }
  });

  it("every setting has a German and an English label; dated settings are marked", () => {
    walk(COMPANY_SETTINGS, (f, path) => {
      expect(f.label.de, path).not.toBe("");
      expect(f.label.en, path).not.toBe("");
    });
    expect(field(COMPANY_SETTINGS, "vat").dated).toBe(true);
    expect(COMPANY_SETTINGS.every((f) => f.adminOnly)).toBe(true);
  });
});
