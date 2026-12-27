import { describe, expect, it } from "vitest";
import { Money } from "@payday/core";
import { accountMatches } from "../src/booking/AccountPicker";
import { formatCents, formatRate, parseAmount, rateOn, toLineDto } from "../src/booking/format";

describe("booking dialog helpers", () => {
  it("amounts are parsed in the user's language, with € and spaces allowed; invalid input gives undefined", () => {
    expect(parseAmount("1.234,56 €", "de")?.cents).toBe(123_456n);
    expect(parseAmount("1,234.56", "en")?.cents).toBe(123_456n);
    expect(parseAmount("119", "de")?.cents).toBe(11_900n);
    expect(parseAmount("12,3,4", "de")).toBeUndefined();
    expect(parseAmount("", "de")).toBeUndefined();
    expect(formatCents("11900", "de")).toBe("119,00");
  });

  it("rates show as percent", () => {
    expect(formatRate("19/100", "de")).toBe("19 %");
    expect(formatRate("1/40", "de")).toBe("2,5 %");
    expect(formatRate("1/40", "en")).toBe("2.5 %");
  });

  it("the rate valid on a date is used (rate history)", () => {
    const code = { id: "USt19", kind: "output", rates: [{ from: "2021-01-01", rate: "19/100" }, { from: "2020-07-01", rate: "4/25" }, { from: "2007-01-01", rate: "19/100" }] };
    expect(rateOn(code, "2020-08-01")).toBe("4/25");
    expect(rateOn(code, "2026-01-01")).toBe("19/100");
    expect(rateOn(code, "2000-01-01")).toBeUndefined();
  });

  it("draft lines go to the server as cent strings", () => {
    expect(toLineDto({ account: "590", side: "debit", amount: Money.parse("119,00"), taxCode: null, amountIs: "gross" })).toEqual({
      account: "590", side: "debit", amount: "11900", taxCode: null, amountIs: "gross",
    });
  });

  it("account search: number prefix or part of the name", () => {
    const a = { number: "590", name: "Zinsen", type: "expense" as const, auto: false, active: true };
    expect(accountMatches(a, "59")).toBe(true);
    expect(accountMatches(a, "INS")).toBe(true);
    expect(accountMatches(a, "90")).toBe(false);
  });
});
