import type { ModuleInfo } from "./config.js";

/** Modules shipped with PayDay and their dependencies (PLAN 3.11). Manifests are filled in by M5/M8/M9. */
export const BUILTIN_MODULES: ReadonlyMap<string, ModuleInfo> = new Map([
  ["anlagen", { requires: [], defaultEnabled: true }],
  ["vertraege", { requires: [], defaultEnabled: true }],
  ["direktkredite", { requires: [], defaultEnabled: false }],
  ["mietverwaltung", { requires: [], defaultEnabled: false }],
  ["nebenkosten", { requires: ["mietverwaltung"], defaultEnabled: false }],
]);
