import { describe, expect, it } from "vitest";
import { loadBundle } from "../src/bundle.js";
import { parseBankProfile } from "../src/banks.js";
import { bundle, files } from "./helpers.js";

describe("bank profiles (D0)", () => {
  it("GLS, DKB and ING with a CSV layout and its source", () => {
    expect([...bundle.banks.keys()].sort()).toEqual(["dkb", "gls", "ing"]);
    for (const b of bundle.banks.values()) expect(b.csv.every((c) => c.source.length > 10)).toBe(true);
  });
  it("duplicate ids are refused", () => {
    const r = loadBundle({ ...files, "banks/copy.yaml": files["banks/dkb.yaml"]! });
    expect(!r.ok && r.issues.map((i) => i.message)).toEqual(["duplicate bank id dkb", "duplicate CSV layout id dkb-csv"]);
  });
  it("mistakes in a layout are all named", () => {
    const text = files["banks/dkb.yaml"]!.replace("DD.MM.YY", "MM/DD").replace("verified: true", "verified: yes please").replace("purpose:", "purposes:").replace('"12030000"', '"123"');
    const r = parseBankProfile(text, "x.yaml");
    const messages = r.ok ? [] : r.issues.map((i) => i.message).join("\n");
    for (const part of ["blz", "verified", "date_format", "columns.purposes: unknown", "columns.purpose: required"]) expect(messages).toContain(part);
  });
});
