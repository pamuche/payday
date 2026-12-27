import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The parser for the DATEV PDF, tested with an invented page (no DATEV text in the repository).
const PARSER = fileURLToPath(new URL("../scripts/parse_datev_pdf.py", import.meta.url));

type Word = [x: number, y: number, text: string, height?: number];
const page = (words: Word[]) =>
  `<page width="612" height="792">\n${words
    .map(([x, y, t, h = 8.8]) => `<word xMin="${x}" yMin="${y}" xMax="${x + t.length * 4.5}" yMax="${y + h}">${t}</word>`)
    .join("\n")}\n</page>`;

const PAGE = page([
  [200, 10, "Gültig"], [230, 10, "für"], [246, 10, "2031"],
  // left half: a name over two lines, a footnote number, the name running past the middle
  [190, 100, "AV"], [200, 100, "1111"], [220, 100, "Kaufmanns-"],
  [220, 108.8, "laden"], [244.5, 109, "12)", 5.6],
  [200, 117.6, "1112"], [220, 117.6, "Bunte"], [244.5, 117.6, "Bausteine"], [287, 117.6, "aus"], [302, 117.6, "Ho-"],
  [220, 126.4, "lz"],
  // a heading (larger gap) is not part of the name above
  [220, 141, "Überschrift"],
  // the Posten column of the right half, on the same line as a name of the left half
  [200, 155, "1113"], [220, 155, "Kreisel"], [299.34, 155, "Posten"], [299.34, 163.8, "text"],
  // "– …" belongs to the account above it; reserved ranges are skipped
  [200, 163.8, "1114"], [220, 163.8, "–"], [226, 163.8, "rot"],
  [193, 172.6, "R"], [200, 172.6, "1115"], [205, 181.4, "-19"],
  // right half: function S/AV, a year inside a name
  [425, 100, "S/AV"], [443, 100, "2222"], [463, 100, "Murmeln"], [463, 108.8, "aus"], [480, 108.8, "2030"],
  [443, 117.6, "2223"], [463, 117.6, "Kreide"],
]);

describe("parse_datev_pdf.py", () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "skr04-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const parse = (text: string) => {
    writeFileSync(join(dir, "in.html"), text);
    execFileSync("python3", ["-I", PARSER, join(dir, "in.html"), join(dir, "out.json")], { stdio: "pipe" });
    return JSON.parse(readFileSync(join(dir, "out.json"), "utf8")) as {
      year: number;
      accounts: { number: string; name: string; flags: string[]; notes: number[] }[];
    };
  };

  it("reads year, numbers, names, functions and footnotes from the word positions", () => {
    const r = parse(PAGE);
    expect(r.year).toBe(2031);
    expect(r.accounts.map((a) => [a.number, a.name, a.flags, a.notes])).toEqual([
      ["1111", "Kaufmannsladen", ["AV"], [12]],
      ["1112", "Bunte Bausteine aus Holz", [], []],
      ["1113", "Kreisel", [], []],
      ["1114", "Kreisel – rot", [], []],
      ["2222", "Murmeln aus 2030", ["S", "AV"], []],
      ["2223", "Kreide", [], []],
    ]);
  });
  it("rejects a PDF without a year", () => {
    expect(() => parse(page([[200, 100, "1111"], [220, 100, "Kreisel"]]))).toThrow(/not a DATEV-Kontenrahmen/);
  });
});
