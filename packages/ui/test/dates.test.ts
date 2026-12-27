import { describe, expect, it } from "vitest";
import { formatDateText, parseDateText } from "../src/dates";

describe("date fields in the app language", () => {
  it("reads German and ISO dates", () => {
    expect(parseDateText("15.01.2026")).toBe("2026-01-15");
    expect(parseDateText("1.2.26")).toBe("2026-02-01");
    expect(parseDateText(" 2026-03-09 ")).toBe("2026-03-09");
  });
  it("refuses impossible or partial dates", () => {
    for (const s of ["31.02.2026", "2026-13-01", "15.01.", "15.01.202", "abc", ""]) expect(parseDateText(s)).toBeUndefined();
  });
  it("shows dates in the language: TT.MM.JJJJ in German, ISO in English", () => {
    expect(formatDateText("2026-01-15", "de")).toBe("15.01.2026");
    expect(formatDateText("2026-01-15", "en")).toBe("2026-01-15");
    expect(formatDateText("", "de")).toBe("");
  });
  it("round-trips every day of a leap year", () => {
    for (let d = new Date(Date.UTC(2024, 0, 1)); d.getUTCFullYear() === 2024; d.setUTCDate(d.getUTCDate() + 1)) {
      const iso = d.toISOString().slice(0, 10);
      expect(parseDateText(formatDateText(iso, "de"))).toBe(iso);
    }
  });
});
