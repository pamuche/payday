import { describe, expect, it } from "vitest";
import { checkPartyChange, nextPersonalNumber, personalAccountsNeeded, type Party } from "../../packages/core/src/index.js";

const ranges = { debitor: { from: "10000", to: "69999" }, kreditor: { from: "70000", to: "99999" } };

describe("contacts as Personenkonten (C18)", () => {
  it("next number: start of the range, one above the highest used, undefined when full", () => {
    expect(nextPersonalNumber(ranges.debitor, [])).toBe("10000");
    expect(nextPersonalNumber(ranges.debitor, ["10000", "10007", "70001", "123"])).toBe("10008");
    expect(nextPersonalNumber({ from: "10", to: "11" }, ["10", "11"])).toBeUndefined();
  });

  it("Personenkonten only for contacts posted on a Sammelkonto (by role)", () => {
    const roles = { forderungen_ll: "110", verbindlichkeiten_ll: "200", bank_default: "100" };
    const need = personalAccountsNeeded(
      [
        { account: "200", partyId: "sup" },
        { account: "110", partyId: "cus" },
        { account: "110", partyId: "both" },
        { account: "200", partyId: "both" },
        { account: "100", partyId: "cash" }, // paid at once: no Personenkonto
        { account: "200" }, // no contact
      ],
      roles,
    );
    expect([...need.entries()].map(([k, v]) => [k, [...v].sort()])).toEqual([
      ["sup", ["kreditor"]],
      ["cus", ["debitor"]],
      ["both", ["debitor", "kreditor"]],
    ]);
    expect(personalAccountsNeeded([{ account: "200", partyId: "x" }], {}).size).toBe(0); // chart without the roles
  });


  it("a contact in use can be renamed, but keeps its numbers", () => {
    const before: Party = { id: "p", name: "Lieferant Nord", roles: ["supplier"], kreditorNo: "70000" };
    expect(checkPartyChange(before, { ...before, name: "Nord Handel GmbH", iban: "DE89370400440532013000" }, true)).toEqual([]);
    expect(checkPartyChange(before, { ...before, kreditorNo: "70005" }, true)).toHaveLength(1);
    expect(checkPartyChange(before, { ...before, kreditorNo: "70005" }, false)).toEqual([]);
    expect(checkPartyChange(before, { ...before, name: " " }, false)).toEqual(["name is empty"]);
  });
});
