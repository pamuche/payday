import { readFileSync } from "node:fs";
import { Money } from "@payday/core";
import { loadBundleOrThrow, parseCsv } from "@payday/data";
import { readAllData } from "@payday/data/fs";
import { readBankFile, type BankTransaction } from "../src/index.js";

const root = new URL("../../../tests/fixtures/", import.meta.url);
export const profiles = [...loadBundleOrThrow(readAllData()).banks.values()];
export const bytes = (path: string) => new Uint8Array(readFileSync(new URL(`bank/${path}`, root)));
export const read = (path: string) => readBankFile(bytes(path), profiles);
export const readText = (text: string) => readBankFile(new TextEncoder().encode(text), profiles);

export const row = (t: BankTransaction) => [t.bookingDate, t.valueDate, t.amount.format(), t.name ?? "", t.iban ?? "", t.purpose];
/** Hand-written expected transactions. */
export const expected = (name: string) => parseCsv(readFileSync(new URL(`expected/bank/${name}`, root), "utf8"), name).rows.map((r) => r.cells);

export const tx = (bookingDate: string, amount: string, extra: Partial<BankTransaction> = {}): BankTransaction => ({
  bookingDate,
  valueDate: bookingDate,
  amount: Money.parse(amount),
  purpose: "Test",
  ...extra,
});
