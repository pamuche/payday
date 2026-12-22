import { describe, expect, it } from "vitest";
import { loadBundle } from "../src/bundle.js";
import { parseLegalForm, parseSizeClasses } from "../src/profiles.js";
import { bundle, files } from "./helpers.js";

describe("bundled legal data", () => {
  it("GmbH profile: Kleinst layouts and known closing steps", () => {
    const g = bundle.legalForms.get("gmbh")!;
    expect(g.layouts.kleinst).toEqual({
      bilanz: "hgb-266-kleinst",
      guv: "hgb-275-5",
    });
    expect(g.closingSteps.map((s) => s.type)).toContain("close_pl_accounts");
  });
  it("size classes 2024: Kleinst limits 450 T€ / 900 T€ / 10", () => {
    const k = bundle.sizeClasses.get("hgb-267-2024")!.classes[0]!;
    expect(k).toEqual({
      id: "kleinst",
      balanceSheetTotal: 450000n,
      revenue: 900000n,
      employees: 10,
    });
  });
  it("layouts: Kleinst Bilanz and § 275 (5) GuV", () => {
    expect(bundle.layouts.get("hgb-266-kleinst")!.statement).toBe("bilanz");
    expect(bundle.layouts.get("hgb-275-5")!.positions.map((p) => p.id)).toEqual(
      ["guv.1", "guv.2", "guv.3", "guv.4", "guv.5", "guv.6", "guv.7", "guv.8"],
    );
  });
});

describe("several tax code files", () => {
  const custom = files["tax/de-ust.yaml"]!.replace(
    "id: de-ust",
    "id: de-ust-custom",
  ).replace(/^ {2}USt7:[\s\S]*?(?=^ {2}IGE19:)/m, "");
  it("a second tax code file loads next to de-ust", () => {
    const r = loadBundle({ ...files, "tax/de-ust-custom.yaml": custom });
    expect(r.ok && [...r.value.taxSets.keys()].sort()).toEqual([
      "de-ust",
      "de-ust-custom",
    ]);
  });
  it("two files with the same id are refused", () => {
    const r = loadBundle({
      ...files,
      "tax/copy.yaml": files["tax/de-ust.yaml"]!,
    });
    expect(!r.ok && r.issues.map((i) => i.message)).toContainEqual(
      "duplicate tax code file id de-ust",
    );
  });
  it("a chart is checked against the tax code file named in its manifest", () => {
    const f = {
      ...files,
      "tax/de-ust-custom.yaml": custom,
      "charts/testframe/manifest.yaml": files[
        "charts/testframe/manifest.yaml"
      ]!.replace("tax_codes: de-ust", "tax_codes: de-ust-custom"),
    };
    const r = loadBundle(f);
    // testframe uses USt7, which the custom file does not have
    expect(!r.ok && r.issues).toContainEqual(
      expect.objectContaining({
        file: "charts/testframe/accounts.csv",
        message: "unknown tax code USt7",
      }),
    );
  });
  it("an unknown tax code file in the manifest is refused", () => {
    const f = {
      ...files,
      "charts/testframe/manifest.yaml": files[
        "charts/testframe/manifest.yaml"
      ]!.replace("tax_codes: de-ust", "tax_codes: xx"),
    };
    const r = loadBundle(f);
    expect(!r.ok && r.issues).toContainEqual(
      expect.objectContaining({
        message: "tax_codes: unknown tax code file xx",
      }),
    );
  });
});

describe("cross-file checks", () => {
  it("a legal form whose equity role is missing in a chart is rejected", () => {
    const f = {
      ...files,
      "legal-forms/gmbh.yaml": files["legal-forms/gmbh.yaml"]!.replace(
        "  - verlustvortrag",
        "  - verlustvortrag\n  - sonderposten",
      ),
    };
    const r = loadBundle(f);
    expect(!r.ok && r.issues.map((i) => i.message)).toContainEqual(
      expect.stringMatching(
        /sonderposten is missing \(needed by legal form gmbh\)/,
      ),
    );
  });
  it("issues inside a chart are reported with the chart folder", () => {
    const f = {
      ...files,
      "charts/testframe/roles.yaml":
        files["charts/testframe/roles.yaml"]! + 'x: "999"\n',
    };
    const r = loadBundle(f);
    expect(!r.ok && r.issues).toContainEqual(
      expect.objectContaining({ file: "charts/testframe/roles.yaml" }),
    );
  });
  it("a legal form with an unknown closing step is rejected", () => {
    const r = parseLegalForm(
      files["legal-forms/gmbh.yaml"]!.replace("type: afa_run", "type: magic"),
      "gmbh.yaml",
    );
    expect(!r.ok && r.issues[0]!.message).toMatch(
      /unknown closing step type magic/,
    );
  });
  it("size class limits must grow", () => {
    const r = parseSizeClasses(
      files["size-classes/hgb-267-2024.yaml"]!.replace(
        'balance_sheet_total: "7500000"',
        'balance_sheet_total: "400000"',
      ),
      "s.yaml",
    );
    expect(!r.ok && r.issues[0]!.message).toMatch(/must grow/);
  });
});
