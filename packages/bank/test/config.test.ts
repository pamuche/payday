import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bankProfileToYaml, parseBankProfile, type CsvPreset } from "@payday/data";
import { BankFileError, inspectCsv, readBankFile } from "../src/index.js";
import { bytes, expected, profiles, row } from "./helpers.js";

const yaml = readFileSync(new URL("../../../tests/fixtures/bank/import-configs/beispielbank.yaml", import.meta.url), "utf8");
const parsed = parseBankProfile(yaml, "x");
if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
const own = parsed.value.csv[0]!;
const FILE = "csv/custom/beispielbank-2026-01.csv";
const enc = (s: string) => new TextEncoder().encode(s);
const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    if (e instanceof BankFileError) return e.issue.code;
    throw e;
  }
  return "no error";
};

describe("own import configuration (D6)", () => {
  it("the file reads and writes unchanged", () => expect(bankProfileToYaml(parsed.value)).toBe(yaml));
  it("reads a CSV no bundled layout knows: comma, slashes, two amount columns, joined purpose", () => {
    expect(code(() => readBankFile(bytes(FILE), profiles))).toBe("bank_file_unknown");
    const s = readBankFile(bytes(FILE), profiles, { own: [own] }).statements[0]!;
    expect(s.transactions.map(row)).toEqual(expected("beispielbank-2026-01.csv"));
    expect([s.opening?.format(), s.closing?.format()]).toEqual(["5.000,00", "4.285,50"]);
  });
  it("a chosen configuration that doesn't fit is refused; others are still recognised", () => {
    expect(code(() => readBankFile(bytes("csv/dkb/dkb-2026-01.csv"), profiles, { only: own }))).toBe("bank_config_mismatch");
    expect(readBankFile(bytes("csv/dkb/dkb-2026-01.csv"), profiles, { own: [own] }).format).toBe("dkb-csv");
  });
  it("an own configuration goes before the bundled one", () => {
    const mine: CsvPreset = { ...profiles.find((p) => p.id === "dkb")!.csv[0]!, id: "mine", columns: { booking_date: ["Buchungsdatum"], purpose: ["Verwendungszweck"], amount: ["Betrag (€)"] } };
    expect(readBankFile(bytes("csv/dkb/dkb-2026-01.csv"), profiles, { own: [mine] }).format).toBe("mine");
  });
  it("unsigned amounts with a Soll/Haben mark", () => {
    const preset: CsvPreset = { ...own, delimiter: ";", dateFormat: "DD.MM.YYYY", amountFormat: "de-DE", columns: { booking_date: ["Tag"], purpose: ["Text"], amount: ["Betrag"], sign: ["S/H"] }, outgoing: ["S"] };
    const t = readBankFile(enc("Tag;Text;Betrag;S/H\n1.2.2026;a;10,00;S\n02.02.2026;b;5,00;H\n"), [], { own: [preset] }).statements[0]!.transactions;
    expect(t.map((x) => [x.bookingDate, x.amount.format()])).toEqual([["2026-02-01", "-10,00"], ["2026-02-02", "5,00"]]);
  });
  it("a row without any amount and a date in another format are refused", () => {
    const text = new TextDecoder().decode(bytes(FILE));
    expect(code(() => readBankFile(enc(text.replace("25.00", "")), [], { own: [own] }))).toBe("bank_amount");
    expect(code(() => readBankFile(enc(text.replace("20/01/2026,20", "20.01.2026,20")), [], { own: [own] }))).toBe("bank_date");
  });
});

describe("first look at a file", () => {
  it("separator, header line and formats of an unknown file", () => {
    expect(inspectCsv(bytes(FILE), profiles)).toMatchObject({ delimiter: ",", headerRow: 1, dateFormat: "DD/MM/YYYY", amountFormat: "en" });
  });
  it("known column names are suggested", () => {
    const i = inspectCsv(bytes("csv/ing/ing-2026-01.csv"), profiles);
    expect(i.rows[i.headerRow]![0]).toBe("Buchung");
    expect(i).toMatchObject({ delimiter: ";", dateFormat: "DD.MM.YYYY", amountFormat: "de-DE", columns: { booking_date: "Buchung", purpose: "Verwendungszweck", amount: "Betrag" } });
    expect(inspectCsv(bytes("csv/dkb/dkb-2026-01.csv"), profiles)).toMatchObject({ dateFormat: "DD.MM.YY", columns: { name_in: "Zahlungspflichtige*r" } });
  });
  it("month first when a day can't be a month", () => expect(inspectCsv(enc("a,b\n01/20/2026,1.00\n"), []).dateFormat).toBe("MM/DD/YYYY"));
  it("CAMT, MT940 and text without a table", () => {
    expect(code(() => inspectCsv(bytes("camt053/gls-2026-01.xml"), profiles))).toBe("bank_config_not_csv");
    expect(code(() => inspectCsv(bytes("mt940/gls-2026-01.sta"), profiles))).toBe("bank_config_not_csv");
    expect(code(() => inspectCsv(enc("hello"), profiles))).toBe("bank_file_unknown");
  });
});

describe("mistakes in a configuration file", () => {
  it.each([
    ["no amount", yaml.replace("debit: Abgang", "").replace("credit: Zugang", ""), "columns.amount: required"],
    ["amount and debit", yaml.replace("balance:", "amount:"), "either amount or debit"],
    ["separator", yaml.replace('delimiter: ","', 'delimiter: "|"'), "delimiter"],
    ["sign without values", yaml.replace("balance:", "sign:"), "outgoing"],
    ["broken YAML", "id: [", "YAML"],
  ])("%s", (_n, text, want) => {
    const r = parseBankProfile(text, "x.yaml");
    expect(r.ok ? "" : r.issues.map((i) => i.message).join("\n")).toContain(want);
  });
});
