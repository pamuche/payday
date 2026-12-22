import {
  moduleEnabled,
  type CompanyConfig,
  type ModuleInfo,
} from "./config.js";
import type { IsoDate } from "./dates.js";
import type { EntryDraft, LedgerChart } from "./ledger/types.js";

/**
 * What a module declares about itself (PLAN 3.11). Modules have no own money tables:
 * they post through the core (draft with `source`) and use core contacts and documents.
 */
export interface ModuleManifest {
  id: string;
  name: string;
  version: string;
  requires: readonly string[];
  defaultEnabled: boolean;
  /** Chart roles the module books to; the chart must define them when the module is on. */
  roles?: readonly string[];
  ruleActions?: readonly string[];
  closingSteps?: readonly string[];
}

export class ModuleRegistry {
  private readonly manifests = new Map<string, ModuleManifest>();

  constructor(manifests: readonly ModuleManifest[] = []) {
    for (const m of manifests) this.register(m);
    this.checkDependencies();
  }

  register(m: ModuleManifest): void {
    if (!/^[a-z][a-z0-9_]*$/.test(m.id))
      throw new Error(`module id ${m.id}: lower case letters, digits and _`);
    if (this.manifests.has(m.id))
      throw new Error(`module ${m.id} is registered twice`);
    if (!/^\d+\.\d+\.\d+$/.test(m.version))
      throw new Error(`module ${m.id}: version must be MAJOR.MINOR.PATCH`);
    this.manifests.set(m.id, m);
  }

  /** Unknown dependencies and cycles are errors. */
  checkDependencies(): void {
    for (const m of this.manifests.values())
      for (const d of m.requires)
        if (!this.manifests.has(d))
          throw new Error(`module ${m.id} requires unknown module ${d}`);
    const state = new Map<string, "visiting" | "done">();
    const visit = (id: string, path: string[]) => {
      if (state.get(id) === "done") return;
      if (state.get(id) === "visiting")
        throw new Error(
          `module dependency cycle: ${[...path, id].join(" → ")}`,
        );
      state.set(id, "visiting");
      for (const d of this.manifests.get(id)!.requires) visit(d, [...path, id]);
      state.set(id, "done");
    };
    for (const id of this.manifests.keys()) visit(id, []);
  }

  get(id: string): ModuleManifest | undefined {
    return this.manifests.get(id);
  }

  /** The catalog CompanyConfig validation uses. */
  catalog(): ReadonlyMap<string, ModuleInfo> {
    return new Map(
      [...this.manifests].map(([id, m]) => [
        id,
        { requires: m.requires, defaultEnabled: m.defaultEnabled },
      ]),
    );
  }

  /** Roles that enabled modules need but the chart lacks. */
  missingRoles(
    config: Pick<CompanyConfig, "modules">,
    chart: LedgerChart,
  ): { module: string; role: string }[] {
    const out: { module: string; role: string }[] = [];
    for (const m of this.manifests.values())
      if (moduleEnabled(config, m.id))
        for (const r of m.roles ?? [])
          if (!chart.roles[r]) out.push({ module: m.id, role: r });
    return out;
  }

  /** Rule actions and closing steps offered for a company: only those of enabled modules. */
  offered(
    config: Pick<CompanyConfig, "modules">,
    date?: IsoDate,
  ): { ruleActions: string[]; closingSteps: string[] } {
    const on = [...this.manifests.values()].filter((m) =>
      moduleEnabled(config, m.id, date),
    );
    return {
      ruleActions: on.flatMap((m) => m.ruleActions ?? []),
      closingSteps: on.flatMap((m) => m.closingSteps ?? []),
    };
  }
}

/** A module creates bookings only as drafts marked with its id; prepareEntry checks it is enabled. */
export function moduleDraft(
  moduleId: string,
  draft: Omit<EntryDraft, "source">,
): EntryDraft {
  return { ...draft, source: { module: moduleId } };
}

/** Modules shipped with PayDay (PLAN 3.11). Their full manifests grow in M5, M8 and M9. */
export const BUILTIN_MANIFESTS: readonly ModuleManifest[] = [
  {
    id: "anlagen",
    name: "Anlagen",
    version: "0.1.0",
    requires: [],
    defaultEnabled: true,
    closingSteps: ["afa_run"],
  },
  {
    id: "vertraege",
    name: "Verträge",
    version: "0.1.0",
    requires: [],
    defaultEnabled: true,
  },
  {
    id: "direktkredite",
    name: "Direktkredite",
    version: "0.1.0",
    requires: [],
    defaultEnabled: false,
  },
  {
    id: "mietverwaltung",
    name: "Mietverwaltung",
    version: "0.1.0",
    requires: [],
    defaultEnabled: false,
  },
  {
    id: "nebenkosten",
    name: "Nebenkosten",
    version: "0.1.0",
    requires: ["mietverwaltung"],
    defaultEnabled: false,
  },
];

export const BUILTIN_MODULES: ReadonlyMap<string, ModuleInfo> =
  new ModuleRegistry(BUILTIN_MANIFESTS).catalog();
