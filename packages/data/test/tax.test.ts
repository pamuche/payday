import { describe, expect, it } from "vitest";
import { Rate } from "@payday/core";
import { parseTaxCodes, rateAt } from "../src/tax.js";
import { bundle } from "./helpers.js";

const code = (id: string) => bundle.taxSets.get("de-ust")!.codes.get(id)!;
const pct = (r: Rate | undefined) => r?.toString();

describe("bundled German VAT codes (tax/de-ust.yaml)", () => {
  it.each([
    ["VSt19", "2019-12-31", "19/100"],
    ["VSt19", "2020-07-01", "4/25"], // 16 %
    ["VSt19", "2020-12-31", "4/25"],
    ["VSt19", "2021-01-01", "19/100"],
    ["USt7", "2020-08-15", "1/20"], // 5 %
    ["USt7", "2026-06-01", "7/100"],
    ["RC13b19", "2026-01-01", "19/100"],
  ])("%s on %s is %s", (id, date, expected) => {
    expect(pct(rateAt(code(id), date))).toBe(expected);
  });
  it("has no rate before the first period", () => {
    expect(rateAt(code("VSt19"), "2006-12-31")).toBeUndefined();
  });
  it("reverse charge and EU acquisition carry both an input and an output role", () => {
    for (const id of ["RC13b19", "RC13b7", "IGE19", "IGE7"]) {
      expect(code(id).inputRole).toBeDefined();
      expect(code(id).outputRole).toBeDefined();
    }
  });
  it("exempt codes have no rates and no roles", () => {
    expect(code("IGL")).toMatchObject({ kind: "exempt", rates: [] });
    expect(code("IGL").inputRole ?? code("IGL").outputRole).toBeUndefined();
  });
});

describe("parseTaxCodes rejects broken files", () => {
  const wrap = (body: string) => `id: t\nsource: s\ncodes:\n${body}`;
  it.each([
    ["unknown kind", "  X: { kind: magic }", /unknown kind/],
    [
      "input without role",
      '  X: { kind: input, rates: [{ from: 2020-01-01, rate: "19" }] }',
      /needs input_role/,
    ],
    [
      "exempt with rates",
      '  X: { kind: exempt, rates: [{ from: 2020-01-01, rate: "0" }] }',
      /must not have rates/,
    ],
    [
      "taxed without rates",
      "  X: { kind: output, output_role: r }",
      /needs rates/,
    ],
    [
      "unquoted rate",
      "  X: { kind: output, output_role: r, rates: [{ from: 2020-01-01, rate: 19 }] }",
      /quoted decimal/,
    ],
    [
      "bad date",
      '  X: { kind: output, output_role: r, rates: [{ from: 2020-13-01, rate: "19" }] }',
      /YYYY-MM-DD/,
    ],
    [
      "unsorted periods",
      '  X: { kind: output, output_role: r, rates: [{ from: 2021-01-01, rate: "19" }, { from: 2020-01-01, rate: "16" }] }',
      /ascending/,
    ],
  ])("%s", (_, body, msg) => {
    const r = parseTaxCodes(wrap(body), "tax.yaml");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.message).join("\n")).toMatch(msg);
  });
  it("reports YAML syntax errors with a line", () => {
    expect(() => parseTaxCodes("id: t\ncodes: [\n", "tax.yaml")).toThrow(
      /tax\.yaml:\d+: YAML/,
    );
  });
});
