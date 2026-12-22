import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { parseCsv, writeCsv } from "../src/csv.js";
import { DataFileError } from "../src/issues.js";

describe("parseCsv", () => {
  it("reads quoted fields with ; and doubled quotes", () => {
    const t = parseCsv('a;b\n"x;y";"say ""hi"""\n', "f.csv");
    expect(t.rows[0]!.cells).toEqual(["x;y", 'say "hi"']);
  });
  it("accepts BOM and CRLF, skips blank lines, keeps line numbers", () => {
    const t = parseCsv("\ufeffa;b\r\n1;2\r\n\r\n3;4\r\n", "f.csv");
    expect(t.header).toEqual(["a", "b"]);
    expect(t.rows).toEqual([
      { line: 2, cells: ["1", "2"] },
      { line: 4, cells: ["3", "4"] },
    ]);
  });
  it("counts lines inside a multi-line quoted field", () => {
    const t = parseCsv('a\n"x\ny"\nz\n', "f.csv");
    expect(t.rows.map((r) => r.line)).toEqual([2, 4]);
  });
  it("reports an unterminated quote with its line", () => {
    try {
      parseCsv('a\n1\n"open\n', "f.csv");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(DataFileError);
      expect((e as DataFileError).issue).toEqual({
        file: "f.csv",
        line: 3,
        message: "unterminated quoted field",
      });
    }
  });
  it("rejects text after a closing quote", () => {
    expect(() => parseCsv('a\n"x"y\n', "f.csv")).toThrow(/after closing quote/);
  });
  it("rejects an empty file", () => {
    expect(() => parseCsv("", "f.csv")).toThrow(/empty/);
  });
  it("round trip: parse(write(rows)) gives the rows back (property)", () => {
    const cell = fc.string({
      unit: fc.constantFrom("a", "Ä", ";", '"', "\n", " ", "1"),
    });
    fc.assert(
      fc.property(fc.array(fc.tuple(cell, cell), { minLength: 1 }), (rows) => {
        const nonBlank = rows.filter((r) => !(r[0] === "" && r[1] === ""));
        const t = parseCsv(writeCsv(["h1", "h2"], nonBlank), "f.csv");
        expect(t.rows.map((r) => r.cells)).toEqual(nonBlank);
      }),
    );
  });
});
