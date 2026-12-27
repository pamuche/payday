import { describe, expect, it } from "vitest";
import { batchChangeFrom, emptyBatchForm, isEmptyChange } from "../src/journal/batchForm";

describe("batch form (C15)", () => {
  it("an untouched form changes nothing", () => {
    expect(isEmptyChange(batchChangeFrom(emptyBatchForm()))).toBe(true);
  });

  it("only switched-on fields and complete account pairs are sent; removing a category sends an empty value", () => {
    const f = {
      ...emptyBatchForm(),
      dateOn: true,
      date: "2026-04-30",
      textOn: true,
      text: "",
      replace: [{ from: "100", to: "105" }, { from: "590" }, { from: "1", to: "1" }],
      taxOn: true,
      taxAccount: "590",
      taxCode: "none",
      categories: { projekt: " Neubau ", bereich: "" },
      removeCategories: ["foerderung"],
    };
    expect(batchChangeFrom(f)).toEqual({
      date: "2026-04-30",
      text: "",
      replaceAccounts: [{ from: "100", to: "105" }],
      setTaxCode: { account: "590", code: null },
      categories: { projekt: "Neubau", foerderung: "" },
    });
    expect(batchChangeFrom({ ...emptyBatchForm(), dateOn: false, date: "2026-01-01", taxAccount: "590" })).toEqual({});
  });
});
