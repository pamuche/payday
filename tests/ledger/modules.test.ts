import { describe, expect, it } from "vitest";
import {
  BUILTIN_MANIFESTS,
  ModuleRegistry,
  checkParty,
  moduleDraft,
  prepareEntry,
  type ModuleManifest,
} from "../../packages/core/src/index.js";
import { charts, credit, ctxFor, debit, newId, role } from "./setup.js";

const [, chart] = charts[0]!;
const bank = role(chart, "bank_default");
const expense = role(chart, "zinsaufwand");

/** A dummy module that books interest through the core, like Direktkredite will (PLAN 3.11). */
const dummy: ModuleManifest = {
  id: "dummy",
  name: "Dummy",
  version: "1.0.0",
  requires: [],
  defaultEnabled: false,
  roles: ["zinsaufwand", "dummy_role"],
  ruleActions: ["dummy_match"],
  closingSteps: ["dummy_interest_run"],
};
const registry = new ModuleRegistry([...BUILTIN_MANIFESTS, dummy]);
const cfg = (
  modules: Record<string, { enabled: boolean; validFrom?: string }>,
) => ({ modules });
const ctxWith = (modules: Record<string, unknown>) => {
  // the registry's catalog validates the company config
  const c = ctxFor(chart, {}, {});
  return {
    ...c,
    config: {
      ...c.config,
      modules: {
        ...c.config.modules,
        ...(modules as Record<
          string,
          { enabled: boolean; validFrom?: string }
        >),
      },
    },
  };
};

describe("module registry", () => {
  it("refuses duplicate ids, unknown dependencies, cycles and bad versions", () => {
    expect(() => new ModuleRegistry([dummy, dummy])).toThrow(/twice/);
    expect(
      () => new ModuleRegistry([{ ...dummy, requires: ["nope"] }]),
    ).toThrow(/unknown module nope/);
    expect(
      () =>
        new ModuleRegistry([
          { ...dummy, id: "a", requires: ["b"] },
          { ...dummy, id: "b", requires: ["a"] },
        ]),
    ).toThrow(/cycle/);
    expect(() => new ModuleRegistry([{ ...dummy, version: "1" }])).toThrow(
      /MAJOR.MINOR.PATCH/,
    );
  });
  it("catalog carries dependencies and defaults for the config check", () => {
    expect(registry.catalog().get("nebenkosten")).toEqual({
      requires: ["mietverwaltung"],
      defaultEnabled: false,
    });
  });
  it("only enabled modules offer rule actions and closing steps", () => {
    expect(
      registry.offered(cfg({ dummy: { enabled: false } })).ruleActions,
    ).not.toContain("dummy_match");
    expect(registry.offered(cfg({ dummy: { enabled: true } }))).toMatchObject({
      ruleActions: ["dummy_match"],
      closingSteps: ["dummy_interest_run"],
    });
  });
  it("reports chart roles an enabled module needs but the chart lacks", () => {
    expect(
      registry.missingRoles(cfg({ dummy: { enabled: true } }), chart),
    ).toEqual([{ module: "dummy", role: "dummy_role" }]);
    expect(
      registry.missingRoles(cfg({ dummy: { enabled: false } }), chart),
    ).toEqual([]);
  });
});

describe("modules post only through the core", () => {
  const entry = (date: string) =>
    moduleDraft("dummy", {
      id: newId(),
      date,
      text: "Zinsen",
      lines: [debit(expense, "12,50"), credit(bank, "12,50")],
    });

  it("a disabled module can't post", () => {
    const r = prepareEntry(
      entry("2026-03-10"),
      ctxWith({ dummy: { enabled: false } }),
    );
    expect(!r.ok && r.issues.map((i) => i.code)).toEqual(["module_disabled"]);
  });
  it("an enabled module posts like any entry, marked with its id", () => {
    const r = prepareEntry(
      entry("2026-03-10"),
      ctxWith({ dummy: { enabled: true } }),
    );
    expect(r.ok && r.value.source).toEqual({ module: "dummy" });
  });
  it("a module switched on later can't post before its date", () => {
    const c = ctxWith({ dummy: { enabled: true, validFrom: "2026-07-01" } });
    expect(prepareEntry(entry("2026-06-30"), c).ok).toBe(false);
    expect(prepareEntry(entry("2026-07-01"), c).ok).toBe(true);
  });
  it("module entries get the same double-entry checks", () => {
    const bad = moduleDraft("dummy", {
      id: newId(),
      date: "2026-03-10",
      text: "x",
      lines: [debit(expense, "12,50"), credit(bank, "12,00")],
    });
    const r = prepareEntry(bad, ctxWith({ dummy: { enabled: true } }));
    expect(!r.ok && r.issues.map((i) => i.code)).toContain("unbalanced");
  });
});

describe("contacts", () => {
  it("a contact can have several roles", () => {
    expect(
      checkParty({
        id: "1",
        name: "Erika Muster",
        roles: ["tenant", "lender"],
        iban: "DE89370400440532013000",
      }),
    ).toEqual([]);
  });
  it.each([
    [{ name: " ", roles: ["tenant"] }, "name is empty"],
    [{ name: "A", roles: [] }, "a contact needs at least one role"],
    [{ name: "A", roles: ["tenant", "tenant"] }, "duplicate role"],
    [{ name: "A", roles: ["boss"] }, "unknown role boss"],
    [{ name: "A", roles: ["supplier"], iban: "DE00123" }, "invalid IBAN"],
    [{ name: "A", roles: ["supplier"], vatId: "123" }, "invalid VAT id"],
  ])("refuses %j", (p, msg) => {
    expect(
      checkParty({ id: "1", ...(p as { name: string; roles: never[] }) }),
    ).toContain(msg);
  });
});
