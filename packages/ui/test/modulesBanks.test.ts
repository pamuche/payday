import { describe, expect, it } from "vitest";
import { bankRows, banksToRaw, missingDependencies, moduleRows, modulesToRaw, newBank } from "../src/settings/modulesBanks";

describe("modules and banks in the company settings (A11)", () => {
  it("modules: defaults for missing ones, round trip, dependency hint", () => {
    const rows = moduleRows({ nebenkosten: { enabled: true, valid_from: "2026-03-01" } });
    expect(rows.find((r) => r.id === "anlagen")!.enabled).toBe(true); // default on
    expect(rows.find((r) => r.id === "nebenkosten")).toMatchObject({ enabled: true, validFrom: "2026-03-01" });
    expect(missingDependencies(rows)).toEqual([{ id: "nebenkosten", needs: "mietverwaltung" }]);
    const raw = modulesToRaw(rows);
    expect(raw.nebenkosten).toEqual({ enabled: true, valid_from: "2026-03-01" });
    expect(raw.anlagen).toEqual({ enabled: true });
    expect(moduleRows(raw)).toEqual(rows);
  });

  it("banks: copy, new id that is free, empty texts left out", () => {
    const stored = [{ id: "bank-2", bank: "gls", account: "100", connector: "file" }];
    const rows = bankRows(stored);
    rows[0]!.bank = "dkb";
    expect(stored[0]!.bank).toBe("gls");
    const added = newBank(rows);
    expect(added.id).toBe("bank-3");
    expect(banksToRaw([...rows, added])[1]).toEqual({ id: "bank-3", connector: "file" });
    expect(bankRows(undefined)).toEqual([]);
  });
});
