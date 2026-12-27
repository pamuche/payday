import { describe, expect, it } from "vitest";
import {
  exportChart,
  parseChart,
  reportPositionOf,
  type ChartFiles,
} from "../src/chart.js";
import { bundle, chartFiles, ctx, hasSkr04, skr04Ids } from "./helpers.js";

describe("bundled charts", () => {
  it("load without issues", () => {
    expect([...bundle.charts.keys()]).toContain("testframe");
  });
  it.skipIf(!skr04Ids.length).each(skr04Ids)(
    "%s: the whole DATEV list, 400 accounts active, all with a report position and an EÜR line",
    (id) => {
      const c = bundle.charts.get(id)!;
      expect(c.accounts.length).toBeGreaterThan(1500);
      expect(c.accounts.filter((a) => a.active)).toHaveLength(400);
      for (const a of c.accounts) {
        expect(reportPositionOf(c, a), a.number).toBeDefined();
        expect(c.euerMap.some((r) => a.number >= r.from && a.number <= r.to), a.number).toBe(true);
      }
    },
  );
  it.skipIf(!skr04Ids.length).each(skr04Ids)("%s: tax codes of the automatic accounts", (id) => {
    const code = (n: string) => bundle.charts.get(id)!.accounts.find((a) => a.number === n)!.taxCode;
    const want: Record<string, string | undefined> = {
      "4400": "USt19", "4300": "USt7", "5400": "VSt19", "5300": "VSt7", "4862": "USt19",
      "4736": "USt19", "5736": "VSt19", // Skonti (function S/AM, S/AV)
      "5425": "IGE19", "5162": "IGE19", "5923": "RC13b19", "5910": "RC13b7", "4335": "RC13bOUT",
      // Dreiecksgeschäft, Umsatzsteuerlager, Neufahrzeuge, 16 %: de-ust has no code for them
      "5553": undefined, "5565": undefined, "5440": undefined, "4340": undefined,
    };
    expect(Object.fromEntries(Object.keys(want).map((n) => [n, code(n)]))).toEqual(want);
  });
  it.skipIf(!skr04Ids.length).each(skr04Ids)("%s: accounts outside the GmbH selection", (id) => {
    const c = bundle.charts.get(id)!;
    const of = (n: string) => {
      const a = c.accounts.find((x) => x.number === n)!;
      return [a.type, reportPositionOf(c, a), a.active];
    };
    expect(of("7200")).toEqual(["expense", "guv.5", false]); // Abschreibungen auf Finanzanlagen
    expect(of("7451")).toEqual(["revenue", "guv.2", false]);
    expect(of("7551")).toEqual(["expense", "guv.6", false]);
    expect(of("7750")).toEqual(["closing", "none", false]); // Ergebnisverwendung
  });
  it.skipIf(!bundle.charts.has("skr04-2027"))("SKR04 2027 follows DATEV's change list 2026/2027", () => {
    const c = bundle.charts.get("skr04-2027")!;
    const numbers = new Set(c.accounts.map((a) => a.number));
    expect(["6969", "9057"].filter((n) => !numbers.has(n))).toEqual([]); // new
    expect(
      ["2963", "2964", "2965", "2966", "2967", "2968", "2969", "4136", "4138", "5787", "5795", "9101", "9102"]
        .filter((n) => numbers.has(n)),
    ).toEqual([]); // now reserved
    expect(c.manifest.validFrom).toBe("2027-01-01");
  });
  it.skipIf(!hasSkr04).each([
    ["1800", "aktiva.B"],
    ["0135", "aktiva.A"],
    ["2900", "passiva.A"],
    ["3300", "passiva.C"],
    ["4400", "guv.1"],
    ["6300", "guv.6"],
    ["7600", "guv.7"],
    ["9000", "none"],
  ])("SKR04 account %s goes to %s", (n, pos) => {
    const c = bundle.charts.get("skr04-2027")!;
    const a = c.accounts.find((x) => x.number === n);
    expect(a, n).toBeDefined();
    expect(reportPositionOf(c, a!)).toBe(pos);
  });
  it("every system role in SKR04 and the test frame points to an active account", () => {
    for (const c of bundle.charts.values())
      for (const [role, n] of Object.entries(c.roles))
        expect(
          c.accounts.find((a) => a.number === n)?.active,
          `${c.manifest.id} ${role}`,
        ).toBe(true);
  });
  it.skipIf(!hasSkr04)(
    "SKR04 and the test frame define the same system roles, so code never needs chart-specific numbers",
    () => {
      const skr = Object.keys(bundle.charts.get("skr04-2027")!.roles);
      const test = Object.keys(bundle.charts.get("testframe")!.roles);
      expect(test.filter((r) => !skr.includes(r))).toEqual([]);
    },
  );
});

describe("export → import round trip", () => {
  it.each([...skr04Ids, "testframe"])(
    "%s",
    (id) => {
      const chart = bundle.charts.get(id)!;
      const again = parseChart(exportChart(chart), ctx);
      expect(again.ok).toBe(true);
      if (again.ok) expect(again.value).toEqual(chart);
    },
  );
  it("is stable: exporting twice gives the same files", () => {
    const chart = bundle.charts.get("testframe")!;
    const once = exportChart(chart);
    const r = parseChart(once, ctx);
    expect(r.ok && exportChart(r.value)).toEqual(once);
  });
});

/** Change one file of the test frame and parse it. */
function broken(file: string, edit: (text: string) => string): ChartFiles {
  const f = chartFiles("testframe");
  f[file] = edit(f[file]!);
  return f;
}
const addRow = (row: string) => (t: string) => t + row + "\n";

describe("invalid chart files are rejected as a whole, with file and line", () => {
  it.each<
    [string, ChartFiles, { file: string; line?: number; message: RegExp }]
  >([
    [
      "missing manifest",
      (() => {
        const f = chartFiles("testframe");
        delete f["manifest.yaml"];
        return f;
      })(),
      { file: "manifest.yaml", message: /missing/ },
    ],
    [
      "bad valid_from",
      broken("manifest.yaml", (t) => t.replace("2020-01-01", "1.1.2020")),
      { file: "manifest.yaml", message: /valid_from/ },
    ],
    [
      "unknown layout",
      broken("manifest.yaml", (t) =>
        t.replace("bilanz: hgb-266-kleinst", "bilanz: nope"),
      ),
      { file: "manifest.yaml", message: /unknown layout nope/ },
    ],
    [
      "layout of the wrong kind",
      broken("manifest.yaml", (t) =>
        t.replace("bilanz: hgb-266-kleinst", "bilanz: hgb-275-5"),
      ),
      { file: "manifest.yaml", message: /is a guv layout/ },
    ],
    [
      "missing column",
      broken("accounts.csv", (t) =>
        t.replace("number;name;type", "number;name;kind"),
      ),
      { file: "accounts.csv", line: 1, message: /unknown column kind/ },
    ],
    [
      "duplicate number",
      broken("accounts.csv", addRow("100;Doppelt;asset;;;aktiva.B;true")),
      {
        file: "accounts.csv",
        line: 46,
        message: /duplicate account number 100 \(first on line 2\)/,
      },
    ],
    [
      "wrong number length",
      broken("accounts.csv", addRow("1000;Zu lang;asset;;;aktiva.B;true")),
      { file: "accounts.csv", line: 46, message: /must have 3 digits/ },
    ],
    [
      "non-digit number",
      broken("accounts.csv", addRow("10A;X;asset;;;aktiva.B;true")),
      { file: "accounts.csv", line: 46, message: /digits only/ },
    ],
    [
      "unknown type",
      broken("accounts.csv", addRow("199;X;aktiv;;;aktiva.B;true")),
      { file: "accounts.csv", line: 46, message: /unknown type "aktiv"/ },
    ],
    [
      "unknown tax code",
      broken("accounts.csv", addRow("499;X;revenue;USt99;;guv.1;true")),
      { file: "accounts.csv", line: 46, message: /unknown tax code USt99/ },
    ],
    [
      "auto without tax code",
      broken("accounts.csv", addRow("499;X;revenue;;true;guv.1;true")),
      { file: "accounts.csv", line: 46, message: /auto needs a tax_code/ },
    ],
    [
      "bad active value",
      broken("accounts.csv", addRow("199;X;asset;;;aktiva.B;ja")),
      { file: "accounts.csv", line: 46, message: /active must be/ },
    ],
    [
      "wrong field count",
      broken("accounts.csv", addRow("199;X;asset")),
      { file: "accounts.csv", line: 46, message: /expected 7 fields, found 3/ },
    ],
    [
      "unknown report position",
      broken("accounts.csv", addRow("199;X;asset;;;aktiva.Z;true")),
      {
        file: "accounts.csv",
        line: 46,
        message: /unknown report position aktiva.Z/,
      },
    ],
    [
      "account without position",
      broken("accounts.csv", addRow("199;X;asset;;;;true")),
      { file: "accounts.csv", line: 46, message: /has no report position/ },
    ],
    [
      "role to a missing account",
      broken("roles.yaml", (t) => t.replace('kasse: "105"', 'kasse: "199"')),
      { file: "roles.yaml", message: /kasse: account 199 does not exist/ },
    ],
    [
      "role to an inactive account",
      broken("roles.yaml", (t) => t.replace('kasse: "105"', 'kasse: "140"')),
      { file: "roles.yaml", message: /kasse: account 140 is inactive/ },
    ],
    [
      "unquoted role number",
      broken("roles.yaml", (t) => t.replace('kasse: "105"', "kasse: 105")),
      { file: "roles.yaml", message: /quoted string/ },
    ],
    [
      "tax role missing for a used tax code",
      broken("roles.yaml", (t) => t.replace(/^umsatzsteuer_7: .*$/m, "")),
      {
        file: "roles.yaml",
        message: /umsatzsteuer_7 is missing \(needed by tax code USt7\)/,
      },
    ],
    [
      "unterminated quote",
      broken("accounts.csv", addRow('199;"X;asset;;;aktiva.B;true')),
      { file: "accounts.csv", line: 46, message: /unterminated/ },
    ],
  ])("%s", (_, files, expected) => {
    const r = parseChart(files, ctx);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues).toContainEqual(
      expect.objectContaining({
        ...expected,
        message: expect.stringMatching(expected.message),
      }),
    );
  });

  it("report-map: overlapping ranges and unknown positions", () => {
    const f = chartFiles("testframe");
    f["report-map.yaml"] =
      'ranges:\n  - { from: "100", to: "199", position: aktiva.B }\n  - { from: "150", to: "250", position: aktiva.B }\n  - { from: "300", to: "399", position: guv.99 }\n';
    const r = parseChart(f, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const msgs = r.issues.map((i) => i.message);
      expect(msgs).toContainEqual(
        expect.stringMatching(/150–250: overlaps 100–199/),
      );
      expect(msgs).toContainEqual(
        expect.stringMatching(/unknown report position guv.99/),
      );
    }
  });

  it("euer-map (EÜR lines): read and exported; overlaps, unknown lines and a missing EÜR layout are refused", () => {
    const good = parseChart(chartFiles("testframe"), ctx);
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.value.manifest.layouts.euer).toBe("euer-anlage");
      expect(good.value.euerMap.find((r) => r.from <= "590" && "590" <= r.to)?.position).toBe("euer.a.zinsen");
      expect(exportChart(good.value)["euer-map.yaml"]).toContain("euer.a.zinsen");
    }
    const f = chartFiles("testframe");
    f["euer-map.yaml"] =
      'ranges:\n  - { from: "100", to: "199", position: none }\n  - { from: "150", to: "250", position: none }\n  - { from: "300", to: "399", position: euer.x.unknown }\n';
    const r = parseChart(f, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      const msgs = r.issues.map((i) => i.message);
      expect(msgs).toContainEqual(expect.stringMatching(/150–250: overlaps 100–199/));
      expect(msgs).toContainEqual(expect.stringMatching(/euer.x.unknown/));
    }
    const noLayout = chartFiles("testframe");
    noLayout["manifest.yaml"] = noLayout["manifest.yaml"]!.replace("  euer: euer-anlage\n", "");
    const r2 = parseChart(noLayout, ctx);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.issues.map((i) => i.message)).toContainEqual(expect.stringMatching(/needs layouts.euer/));
  });

  it("layouts: EÜR positions need the side einnahmen or ausgaben", () => {
    expect(bundle.layouts.get("euer-anlage")?.statement).toBe("euer");
    expect(bundle.layouts.get("euer-anlage")?.positions.every((p) => p.side === "einnahmen" || p.side === "ausgaben")).toBe(true);
  });

  it("personal account ranges (Personenkonten): read, exported, refused when wrong or overlapping", () => {
    const ok = parseChart(chartFiles("testframe"), ctx);
    expect(ok.ok && ok.value.manifest.personalAccounts).toEqual({
      debitor: { from: "10000", to: "69999" },
      kreditor: { from: "70000", to: "99999" },
    });
    const withRanges = (yaml: string) => {
      const f = chartFiles("testframe");
      f["manifest.yaml"] = f["manifest.yaml"]!.replace(/personal_accounts:[\s\S]*?kreditor:[^\n]*\n/, yaml);
      return parseChart(f, ctx);
    };
    const overlap = withRanges('personal_accounts:\n  debitor: { from: "10000", to: "79999" }\n  kreditor: { from: "70000", to: "99999" }\n');
    expect(!overlap.ok && overlap.issues.map((i) => i.message)).toContainEqual(expect.stringMatching(/overlap/));
    const bad = withRanges('personal_accounts:\n  debitor: { from: "1000", to: "69999" }\n  kreditor: { from: "70000", to: "99999" }\n');
    expect(!bad.ok && bad.issues.map((i) => i.message)).toContainEqual(expect.stringMatching(/personal_accounts.debitor/));
    expect(withRanges("").ok).toBe(true); // optional
  });

  it("collects all issues at once instead of stopping at the first", () => {
    const f = broken("accounts.csv", (t) =>
      addRow("199;X;aktiv;;;;ja")(addRow("1;Y;asset;;;aktiva.B;true")(t)),
    );
    const r = parseChart(f, ctx);
    expect(!r.ok && r.issues.length).toBeGreaterThanOrEqual(3);
  });
});
