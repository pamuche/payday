import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { BankFileError, readBankFile } from "../src/index.js";
import { bytes, expected, profiles, read, readText, row } from "./helpers.js";

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof BankFileError) return e.issue.code;
    throw e;
  }
  return "no error";
};
const text = (path: string) => new TextDecoder().decode(bytes(path));

/** A minimal zip (CRC left 0: not checked by the reader). */
function zip(files: [string, Uint8Array][]): Uint8Array {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name);
    const d = deflateRawSync(data);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0);
    l.writeUInt16LE(8, 8);
    l.writeUInt32LE(d.length, 18);
    l.writeUInt32LE(data.length, 22);
    l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(d.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(at, 42);
    local.push(l, n, d);
    central.push(c, n);
    at += 30 + n.length + d.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...local, dir, end]));
}

describe("each format gives the expected transactions (D6)", () => {
  for (const [file, format, want, iban, opening, closing] of [
    ["camt053/gls-2026-01.xml", "camt", "gls-2026-01.csv", "DE89370400440532013000", "10.000,00", "11.638,60"],
    ["camt053/gls-2026-01-20-overlap.xml", "camt", "gls-2026-01-20-overlap.csv", "DE89370400440532013000", "11.067,60", "10.389,10"],
    ["mt940/gls-2026-01.sta", "mt940", "gls-2026-01.csv", "DE89370400440532013000", "10.000,00", "11.638,60"],
    ["csv/gls/gls-2026-01.csv", "gls-csv", "gls-csv-2026-01.csv", "DE89370400440532013000", "10.000,00", "11.638,60"],
    ["csv/dkb/dkb-2026-01.csv", "dkb-csv", "dkb-2026-01.csv", "DE02120300000000202051", "5.000,00", "5.765,21"],
    ["csv/ing/ing-2026-01.csv", "ing-csv", "ing-2026-01.csv", "DE12500105170648489890", "1.000,00", "1.820,00"],
  ] as const)
    it(file, () => {
      const f = read(file);
      expect(f.format).toBe(format);
      expect(f.statements).toHaveLength(1);
      const s = f.statements[0]!;
      expect(s.transactions.map(row)).toEqual(expected(want));
      expect([s.iban, s.opening?.format(), s.closing?.format()]).toEqual([iban, opening, closing]);
    });

  it("periods come from the file; pending DKB transactions are counted and left out", () => {
    const dkb = read("csv/dkb/dkb-2026-01.csv").statements[0]!;
    expect([dkb.from, dkb.to, dkb.pending]).toEqual(["2026-01-01", "2026-01-31", 1]);
    const camt = read("camt053/gls-2026-01-20-overlap.xml").statements[0]!;
    expect([camt.from, camt.to]).toEqual(["2026-01-20", "2026-02-10"]);
  });

  it("references: placeholders are not references; mandate and creditor id are kept", () => {
    for (const file of ["camt053/gls-2026-01.xml", "mt940/gls-2026-01.sta"]) {
      const [rent, customer, phone] = read(file).statements[0]!.transactions;
      expect(rent!.endToEndId).toBe("MIETE-2026-01");
      expect(customer!.endToEndId).toBeUndefined();
      expect([phone!.mandateId, phone!.creditorId]).toEqual(["M-4711", "DE98ZZZ09999999999"]);
    }
  });

  it("layouts not compared with a real export give a hint", () => {
    expect(read("csv/ing/ing-2026-01.csv").warnings.map((w) => w.code)).toEqual(["bank_layout_unverified"]);
    for (const f of ["csv/dkb/dkb-2026-01.csv", "csv/gls/gls-2026-01.csv"]) expect(read(f).warnings).toEqual([]);
  });
});

describe("CAMT details", () => {
  const camt = text("camt053/gls-2026-01.xml");
  it("a zip of daily files is read as one, oldest first", () => {
    const f = readBankFile(zip([["b.xml", bytes("camt053/gls-2026-01-20-overlap.xml")], ["a.xml", bytes("camt053/gls-2026-01.xml")]]), profiles);
    expect(f.statements.map((s) => s.from)).toEqual(["2026-01-01", "2026-01-20"]);
  });
  it("CAMT.052 reports and namespace prefixes", () => {
    const report = camt
      .replaceAll("BkToCstmrStmt", "BkToCstmrAcctRpt").replaceAll("<Stmt>", "<Rpt>").replaceAll("</Stmt>", "</Rpt>")
      .replace(/<(\/?)([A-Z])/g, "<$1ns:$2").replace("xmlns=", "xmlns:ns=");
    expect(readText(report).statements[0]!.transactions).toHaveLength(8);
  });
  it("entries that are not booked yet are left out", () => {
    const s = readText(camt.replace("<Sts>BOOK</Sts>", "<Sts>PDNG</Sts>")).statements[0]!;
    expect([s.transactions.length, s.pending]).toEqual([7, 1]);
  });
  it("a returned payment: money in, the counterparty is the original creditor", () => {
    const returned = camt.replace("<CdtDbtInd>DBIT</CdtDbtInd><Sts>", "<CdtDbtInd>CRDT</CdtDbtInd><RvslInd>true</RvslInd><Sts>");
    const t = readText(returned).statements[0]!.transactions[0]!;
    expect([t.amount.format(), t.name]).toEqual(["1.190,00", "Vermieter Beispiel KG"]);
  });
  it("a collective booking stays one transaction with all purposes", () => {
    const two = "<TxDtls><RmtInf><Ustrd>Teil 1</Ustrd></RmtInf></TxDtls><TxDtls><RmtInf><Ustrd>Teil 2</Ustrd></RmtInf></TxDtls>";
    const t = readText(camt.replace(/<TxDtls>[\s\S]*?<\/TxDtls>/, two)).statements[0]!.transactions[0]!;
    expect([t.amount.format(), t.purpose, t.name]).toEqual(["-1.190,00", "Teil 1 · Teil 2", undefined]);
  });
});

describe("MT940 details", () => {
  const mt = (movement: string, info = "Text") => readText([":20:X", ":25:DE89370400440532013000", ":60F:C260101EUR0,00", `:61:${movement}`, `:86:${info}`, ":62F:C260131EUR0,", "-"].join("\r\n")).statements[0]!;
  it("signs: D and RC out, C and RD in", () => {
    expect(["D", "RC", "C", "RD"].map((s) => mt(`2601020102${s}5,NTRFNONREF`).transactions[0]!.amount.format())).toEqual(["-5,00", "-5,00", "5,00", "5,00"]);
  });
  it("booking date over the turn of the year", () => {
    expect(mt("2601021231D5,NTRFNONREF").transactions[0]).toMatchObject({ valueDate: "2026-01-02", bookingDate: "2025-12-31" });
    expect(mt("2512310102D5,NTRFNONREF").transactions[0]).toMatchObject({ valueDate: "2025-12-31", bookingDate: "2026-01-02" });
  });
  it("Windows-1252, the bank's reference and an unstructured :86:", () => {
    const raw = ":20:X\r\n:25:37040044/532013000\r\n:60F:C260101EUR0,\r\n:61:2601020102D5,NTRFX//REF7\r\n:86:Bürobedarf\r\n:62F:C260131EUR0,\r\n-";
    const s = readBankFile(new Uint8Array(Buffer.from(raw, "latin1")), profiles).statements[0]!;
    expect(s.iban).toBe("DE89370400440532013000");
    expect(s.transactions[0]).toMatchObject({ purpose: "Bürobedarf", bankRef: "REF7" });
  });
});

describe("files that can't be imported are refused with a reason", () => {
  const camt = text("camt053/gls-2026-01.xml");
  const dkb = text("csv/dkb/dkb-2026-01.csv");
  const mt = text("mt940/gls-2026-01.sta");
  it.each([
    ["empty", () => readText("  \n"), "bank_file_empty"],
    ["unknown", () => readText("a;b;c\n1;2;3\n"), "bank_file_unknown"],
    ["truncated XML", () => readText(camt.slice(0, 3000)), "bank_file_broken"],
    ["other XML", () => readText("<a><b/></a>"), "bank_no_statement"],
    ["XML with DOCTYPE", () => readText(`<!DOCTYPE x [<!ENTITY a "b">]>${camt}`), "bank_file_broken"],
    ["foreign currency", () => readText(camt.replace('Ccy="EUR">1190.00', 'Ccy="CHF">1190.00')), "bank_currency"],
    ["fractions of a cent", () => readText(camt.replace(">1190.00", ">1190.005")), "bank_amount"],
    ["impossible date", () => readText(camt.replace("<Dt>2026-01-02</Dt>", "<Dt>2026-02-30</Dt>")), "bank_date"],
    ["MT940 cut off", () => readText(mt.slice(0, mt.indexOf(":62F:"))), "bank_file_broken"],
    ["CSV amount", () => readText(dkb.replace('"3,21"', '"3.21"')), "bank_amount"],
    ["CSV row cut off", () => readText(dkb.replace(/"02\.01\.26"[^\n]*/, '"02.01.26";"02.01.26"')), "bank_file_broken"],
    ["damaged zip", () => readBankFile(zip([["a.xml", bytes("camt053/gls-2026-01.xml")]]).slice(0, 500), profiles), "bank_file_broken"],
    ["mixed zip", () => readBankFile(zip([["a.xml", bytes("camt053/gls-2026-01.xml")], ["b.sta", bytes("mt940/gls-2026-01.sta")]]), profiles), "bank_zip_mixed"],
  ])("%s", (_name, fn, want) => expect(code(fn)).toBe(want));
});
