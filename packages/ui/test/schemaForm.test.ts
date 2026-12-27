import { describe, expect, it } from "vitest";
import { COMPANY_SETTINGS, type SettingField } from "@payday/core";
import { initialValues, isOptionalGroup, isVisible, issuesUnder, setPath, toRaw } from "../src/settings/schemaForm";

const field = (key: string) => COMPANY_SETTINGS.find((f) => f.key === key)!;
const sub = (f: SettingField, key: string) => (f.type as { fields: readonly SettingField[] }).fields.find((x) => x.key === key)!;

describe("settings schema → form values", () => {
  it("start values come from the schema defaults; the short first year starts switched off", () => {
    const v = initialValues(COMPANY_SETTINGS);
    expect(v.gobd_mode).toBe("strict");
    expect(v.size_class).toBe("auto");
    expect(v.fiscal_year).toEqual({ start: "01-01", first_year: undefined });
    expect(isOptionalGroup(sub(field("fiscal_year"), "first_year"))).toBe(true);
    expect(isOptionalGroup(field("vat"))).toBe(false);
  });

  it("fields with `when` are hidden and left out of the result", () => {
    let v = initialValues(COMPANY_SETTINGS);
    v = setPath(v, "vat.valid_from", "2026-01-01");
    const vat = field("vat");
    expect(isVisible(sub(vat, "method"), v.vat as never)).toBe(false);
    expect(toRaw(COMPANY_SETTINGS, v).vat).toEqual({ enabled: false, valid_from: "2026-01-01" });
    v = setPath(v, "vat.enabled", true);
    v = setPath(v, "vat.method", "soll");
    expect(toRaw(COMPANY_SETTINGS, v).vat).toMatchObject({ enabled: true, method: "soll", tax_codes: "de-ust" });
  });

  it("setPath creates nested objects without changing the old value", () => {
    const old = initialValues(COMPANY_SETTINGS);
    const next = setPath(old, "fiscal_year.first_year.start", "2026-04-01");
    expect((next.fiscal_year as Record<string, unknown>).first_year).toEqual({ start: "2026-04-01" });
    expect((old.fiscal_year as Record<string, unknown>).first_year).toBeUndefined();
  });

  it("issues are grouped by the top-level keys of a step", () => {
    const issues = [{ path: "vat.method", message: "x" }, { path: "vat[1].enabled", message: "y" }, { path: "name", message: "z" }];
    expect(issuesUnder(issues, ["vat"]).map((i) => i.message)).toEqual(["x", "y"]);
    expect(issuesUnder(issues, ["name", "legal_form"]).map((i) => i.message)).toEqual(["z"]);
  });
});

describe("fromRaw (company settings, A11)", () => {
  it("is the inverse of toRaw for the wizard fields", async () => {
    const { COMPANY_SETTINGS } = await import("@payday/core");
    const { fromRaw, toRaw } = await import("../src/settings/schemaForm");
    const fields = COMPANY_SETTINGS.filter((f) => f.type.kind !== "list" && f.type.kind !== "map" && f.type.kind !== "text_list");
    const raw = {
      name: "Muster GmbH",
      legal_form: "gmbh",
      chart: "skr04",
      fiscal_year: { start: "01-01" },
      vat: { enabled: true, valid_from: "2026-01-01", method: "soll", filing_period: "monthly", tax_codes: "de-vat" },
    };
    const back = toRaw(fields, fromRaw(fields, raw));
    expect(back).toMatchObject(raw);
    expect(fromRaw(fields, {}).name).toBe("");
  });
});
