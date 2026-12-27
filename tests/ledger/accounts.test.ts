import { describe, expect, it } from "vitest";
import { checkAccount, type AccountFacts, type AccountRecord } from "../../packages/core/src/index.js";

const facts = (over: Partial<AccountFacts> = {}): AccountFacts => ({
  numbers: new Set(["100", "500"]),
  numberLength: 3,
  used: false,
  roles: [],
  taxCodes: new Set(["VSt19"]),
  positions: new Set(["aktiva.B", "guv.3"]),
  ...over,
});
const acc: AccountRecord = { number: "532", name: "Werbung", type: "expense", taxCode: null, auto: false, reportPosition: "guv.3", active: true };
const paths = (a: AccountRecord, f: AccountFacts) => checkAccount(a, f).map((i) => i.path);

describe("chart account changes (B2, A11)", () => {
  it("a new account needs a free number of the right length, name and report position", () => {
    expect(paths(acc, facts())).toEqual([]);
    expect(paths({ ...acc, number: "5320" }, facts())).toEqual(["number"]);
    expect(paths({ ...acc, number: "500" }, facts())).toEqual(["number"]);
    expect(paths({ ...acc, name: " " }, facts())).toEqual(["name"]);
    expect(paths({ ...acc, reportPosition: null }, facts())).toEqual(["report_position"]);
    expect(paths({ ...acc, reportPosition: "guv.99" }, facts())).toEqual(["report_position"]);
    expect(paths({ ...acc, taxCode: "XX" }, facts())).toEqual(["tax_code"]);
    expect(paths({ ...acc, auto: true }, facts())).toEqual(["auto"]);
  });

  it("an account covered by the chart's number ranges needs no position of its own (SKR04)", () => {
    const existing = { ...acc, number: "500", reportPosition: null, active: false };
    const f = facts({ existing, rangePosition: "guv.3" });
    expect(paths({ ...existing, active: true }, f)).toEqual([]);
    expect(paths({ ...existing, reportPosition: "guv.99" }, f)).toEqual(["report_position"]);
  });

  it("an account in use can only be renamed", () => {
    const existing = { ...acc, number: "500", taxCode: "VSt19", auto: true };
    const f = facts({ existing, used: true });
    expect(paths({ ...existing, name: "Wareneinkauf 19 %" }, f)).toEqual([]);
    expect(paths({ ...existing, type: "revenue" }, f)).toEqual(["type"]);
    expect(paths({ ...existing, taxCode: null, auto: false }, f)).toEqual(["tax_code"]);
    expect(paths({ ...existing, reportPosition: "aktiva.B" }, f)).toEqual(["report_position"]);
    expect(paths({ ...existing, active: false }, f)).toEqual(["active"]);
    expect(paths({ ...existing, number: "501" }, f)).toEqual(["number"]);
  });

  it("an unused account can change freely, but a role account stays active", () => {
    const existing = { ...acc, number: "500" };
    expect(paths({ ...existing, type: "revenue", active: false }, facts({ existing }))).toEqual([]);
    expect(paths({ ...existing, active: false }, facts({ existing, roles: ["bank_default"] }))).toEqual(["active"]);
    expect(paths({ ...existing, name: "x" }, facts({ existing, roles: ["bank_default"] }))).toEqual([]);
  });
});
