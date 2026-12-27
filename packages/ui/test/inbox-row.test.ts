import { describe, expect, it } from "vitest";
import { bookItem, isTicked } from "../src/bank/inboxRow";

const open = { id: "t", text: "T" };
const booked = { ...open, booked: { entryId: "e", number: 1, fiscalYear: "2026", date: "2026-01-01", text: "" } };
const loan = { ...open, split: { interest: "1", principal: "2" } };

describe("open bank transactions", () => {
  it("ticked once a Gegenkonto is chosen; a probable double booking only by hand", () => {
    expect(isTicked(open, undefined)).toBe(false);
    expect(isTicked(open, { account: "1" })).toBe(true);
    expect(isTicked(open, { account: "1", ticked: false })).toBe(false);
    expect(isTicked(booked, { account: "1" })).toBe(false);
    expect(isTicked(booked, { account: "1", ticked: true })).toBe(true);
    expect(isTicked(open, { ticked: true })).toBe(false);
  });
  it("what is sent: tax code, Zinskonto only for a loan instalment, confirmed double booking", () => {
    expect(bookItem(open, { account: "1", tax: "auto" })).toEqual({ id: "t", text: "T", account: "1" });
    expect(bookItem(open, { account: "1", tax: "VSt19", interest: "2" })).toEqual({ id: "t", text: "T", account: "1", taxCode: "VSt19" });
    expect(bookItem(loan, { account: "1", tax: "VSt19", interest: "2" })).toEqual({ id: "t", text: "T", account: "1", interestAccount: "2" });
    expect(bookItem(booked, { account: "1" }).evenIfBooked).toBe(true);
  });
});
