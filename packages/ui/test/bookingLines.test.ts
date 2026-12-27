import { describe, expect, it } from "vitest";
import type { JournalLineDto } from "../src/api/client";
import { counterAccountsBySize, debitFirst, needsLines } from "../src/entry/bookingLines";

const line = (account: string, side: "debit" | "credit", amount: string, text?: string) =>
  ({ account, side, amount, ...(text ? { text } : {}) }) as JournalLineDto;

const split = [
  line("402", "credit", "150000"),
  line("215", "credit", "10000"),
  line("101", "debit", "190000"),
  line("300", "credit", "50000"),
  line("410", "debit", "20000"),
];

describe("booking lines in the Kontoblatt", () => {
  it("names the largest counter-account first and leaves out the account itself", () => {
    expect(counterAccountsBySize(split, "402")).toEqual(["101", "300", "410", "215"]);
  });

  it("adds up several lines of one account and keeps the booking order for equal amounts", () => {
    const lines = [line("100", "credit", "300"), line("1", "debit", "100"), line("2", "debit", "100"), line("1", "debit", "0"), line("3", "debit", "60"), line("3", "debit", "60")];
    expect(counterAccountsBySize(lines, "100")).toEqual(["3", "1", "2"]);
  });

  it("needs no extra lines for a booking between two accounts", () => {
    const two = [line("100", "debit", "190000"), line("402", "credit", "190000", "Miete")];
    expect(needsLines(two, "Miete")).toBe(false);
    expect(needsLines(two, "Mieteingang")).toBe(true); // a line text of its own would be lost
    expect(needsLines(split, "Miete")).toBe(true);
  });

  it("lists Soll before Haben with every line kept", () => {
    expect(debitFirst(split).map((l) => l.account)).toEqual(["101", "410", "402", "215", "300"]);
  });
});
