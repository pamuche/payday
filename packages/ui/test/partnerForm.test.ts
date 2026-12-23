import { describe, expect, it } from "vitest";
import type { PartyDto } from "../src/api/client";
import { filterPartners, toInput, toggleRole } from "../src/partners/partnerForm";

const p = (over: Partial<PartyDto>): PartyDto => ({ id: "x", name: "X", roles: ["other"], active: true, uses: 0, ...over });
const list = [
  p({ id: "a", name: "Kunde Süd GmbH", roles: ["customer"], debitorNo: "10000" }),
  p({ id: "b", name: "Lieferant Nord", roles: ["supplier"], kreditorNo: "70000", iban: "DE89370400440532013000" }),
  p({ id: "c", name: "Finanzamt", roles: ["authority"], active: false }),
];
const ids = (r: PartyDto[]) => r.map((x) => x.id);

describe("Geschäftspartner list and form (C18)", () => {
  it("filters by Debitor/Kreditor/other and hides inactive", () => {
    expect(ids(filterPartners(list, "", "all", false))).toEqual(["a", "b", "c"]);
    expect(ids(filterPartners(list, "", "debitor", false))).toEqual(["a"]);
    expect(ids(filterPartners(list, "", "kreditor", false))).toEqual(["b"]);
    expect(ids(filterPartners(list, "", "other", true))).toEqual([]);
  });
  it("searches name, Personenkonto number and IBAN", () => {
    expect(ids(filterPartners(list, "nord", "all", false))).toEqual(["b"]);
    expect(ids(filterPartners(list, "100", "all", false))).toEqual(["a"]);
    expect(ids(filterPartners(list, "de89 3704", "all", false))).toEqual(["b"]);
  });
  it("form values: only set fields, roles toggled", () => {
    expect(toInput(list[1]!)).toEqual({ name: "Lieferant Nord", roles: ["supplier"], active: true, iban: "DE89370400440532013000", kreditorNo: "70000" });
    expect(toggleRole(["supplier"], "customer", true)).toEqual(["supplier", "customer"]);
    expect(toggleRole(["supplier", "customer"], "supplier", false)).toEqual(["customer"]);
  });
});
