import { describe, expect, it } from "vitest";
import { assignPersonalNumbers, checkPartyChange, nextPersonalNumber, type Party } from "../../packages/core/src/index.js";

const ranges = { debitor: { from: "10000", to: "69999" }, kreditor: { from: "70000", to: "99999" } };
const none = { debitor: [], kreditor: [] };

describe("contacts as Personenkonten (C18)", () => {
  it("next number: start of the range, one above the highest used, undefined when full", () => {
    expect(nextPersonalNumber(ranges.debitor, [])).toBe("10000");
    expect(nextPersonalNumber(ranges.debitor, ["10000", "10007", "70001", "123"])).toBe("10008");
    expect(nextPersonalNumber({ from: "10", to: "11" }, ["10", "11"])).toBeUndefined();
  });

  it("customers get a Debitor, suppliers a Kreditor number, both for both; existing numbers stay", () => {
    expect(assignPersonalNumbers({ roles: ["customer"] }, ranges, none)).toEqual({ debitorNo: "10000" });
    expect(assignPersonalNumbers({ roles: ["supplier"] }, ranges, { debitor: [], kreditor: ["70000"] })).toEqual({ kreditorNo: "70001" });
    expect(assignPersonalNumbers({ roles: ["customer", "supplier"] }, ranges, none)).toEqual({ debitorNo: "10000", kreditorNo: "70000" });
    expect(assignPersonalNumbers({ roles: ["lender"] }, ranges, none)).toEqual({});
    expect(assignPersonalNumbers({ roles: ["supplier"], kreditorNo: "70042" }, ranges, none)).toEqual({ kreditorNo: "70042" });
    expect(assignPersonalNumbers({ roles: ["customer"] }, undefined, none)).toEqual({}); // chart without ranges
  });

  it("a contact in use can be renamed, but keeps its numbers", () => {
    const before: Party = { id: "p", name: "Lieferant Nord", roles: ["supplier"], kreditorNo: "70000" };
    expect(checkPartyChange(before, { ...before, name: "Nord Handel GmbH", iban: "DE89370400440532013000" }, true)).toEqual([]);
    expect(checkPartyChange(before, { ...before, kreditorNo: "70005" }, true)).toHaveLength(1);
    expect(checkPartyChange(before, { ...before, kreditorNo: "70005" }, false)).toEqual([]);
    expect(checkPartyChange(before, { ...before, name: " " }, false)).toEqual(["name is empty"]);
  });
});
