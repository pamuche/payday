import { CATEGORY_KEYS, readCategories, type CategorySetting } from "./categories.js";
import { isIsoDate, type IsoDate } from "./dates.js";
import {
  checkFiscalCalendar,
  vatPeriodOf,
  type FilingPeriod,
  type FiscalCalendarSettings,
} from "./fiscal.js";

// The single object through which the core reads a company's settings (PLAN 3.6).
// No code outside the core checks VAT, GoBD mode or the fiscal calendar directly.

export type GobdMode = "strict" | "relaxed";
export type VatMethod = "soll" | "ist";

export interface VatSetting {
  validFrom: IsoDate;
  enabled: boolean;
  /** Tax code file with codes and rates (data/tax/<id>.yaml, copied into the company). Present when enabled. */
  taxCodes?: string;
  /** Present when enabled. */
  method?: VatMethod;
  filingPeriod?: FilingPeriod;
  dauerfristverlaengerung: boolean;
  sondervorauszahlung: boolean;
  features: { reverseCharge13b: boolean; euSupplies: boolean; oss: boolean };
}

export interface ModuleSetting {
  enabled: boolean;
  validFrom?: IsoDate;
}

export interface BankSetting {
  id: string;
  bank: string;
  iban?: string;
  /** Ledger account number in this company's chart. */
  account: string;
  connector: "fints" | "aqbanking" | "file";
  sync?: { onStart: boolean; everyHours?: number };
}

export interface CompanyConfig {
  name: string;
  legalForm: string;
  sizeClass: string;
  chart: string;
  gobdMode: GobdMode;
  locale: string;
  reportLocale: string;
  fiscalYear: FiscalCalendarSettings;
  /** VAT settings over time, ascending by validFrom. */
  vat: VatSetting[];
  modules: Record<string, ModuleSetting>;
  banks: BankSetting[];
  /** Booking categories (C14), at most 5. */
  categories: CategorySetting[];
}

export interface ConfigIssue {
  path: string;
  message: string;
}

export type ConfigResult =
  { ok: true; value: CompanyConfig } | { ok: false; issues: ConfigIssue[] };

/** What a module needs from the catalog to validate a config. */
export interface ModuleInfo {
  requires: readonly string[];
  defaultEnabled: boolean;
}

/** Known values the config is checked against (from the data files and the module registry). */
export interface ConfigCatalog {
  legalForms: ReadonlySet<string>;
  /** size class ids of the legal form's size class file */
  sizeClasses: ReadonlySet<string>;
  charts: ReadonlySet<string>;
  /** ids of the available tax code files */
  taxSets: ReadonlySet<string>;
  modules: ReadonlyMap<string, ModuleInfo>;
  /** Accounts of the company's chart, to check bank accounts. Optional. */
  accounts?: ReadonlySet<string>;
}

/** Top-level keys of company.yaml. The settings schema (config-schema.ts) must describe exactly these. */
export const COMPANY_CONFIG_KEYS = [
  "name",
  "legal_form",
  "size_class",
  "chart",
  "gobd_mode",
  "locale",
  "report_locale",
  "fiscal_year",
  "vat",
  "modules",
  "banks",
  "categories",
] as const;

/** Keys allowed inside the nested settings (kept in step with config-schema.ts by tests). */
export const NESTED_CONFIG_KEYS = {
  fiscal_year: ["start", "first_year"],
  first_year: ["start", "end"],
  vat: ["enabled", "valid_from", "method", "filing_period", "tax_codes", "dauerfristverlaengerung", "sondervorauszahlung", "features"],
  features: ["reverse_charge_13b", "eu_supplies", "oss"],
  module: ["enabled", "valid_from"],
  bank: ["id", "bank", "iban", "account", "connector", "sync"],
  sync: ["on_start", "every_hours"],
  category: CATEGORY_KEYS,
} as const;

function unknownKeys(obj: Record<string, unknown>, allowed: readonly string[], path: string, bad: (p: string, m: string) => void): void {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) bad(`${path}.${k}`, "unknown setting");
}

/** Languages the app and its reports are translated into. Add one here when its translation exists. */
export const SUPPORTED_LOCALES = ["de-DE", "en"] as const;
const FILING: readonly FilingPeriod[] = ["monthly", "quarterly", "yearly"];

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** IBAN check digits (ISO 13616, mod 97). */
export function isValidIban(iban: string): boolean {
  const s = iban.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const v = ch >= "A" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of v) rest = (rest * 10 + Number(digit)) % 97;
  }
  return rest === 1;
}

/** Validate a parsed company.yaml (snake_case keys) into a CompanyConfig. All issues are collected. */
export function parseCompanyConfig(
  raw: unknown,
  cat: ConfigCatalog,
): ConfigResult {
  const issues: ConfigIssue[] = [];
  const bad = (path: string, message: string) => issues.push({ path, message });
  if (!isObj(raw))
    return { ok: false, issues: [{ path: "", message: "expected a mapping" }] };

  const str = (key: string, fallback?: string): string => {
    const v = raw[key] ?? fallback;
    if (typeof v !== "string" || v.trim() === "") {
      bad(key, "required text");
      return "";
    }
    return v;
  };
  const name = str("name");
  const legalForm = str("legal_form");
  if (legalForm && !cat.legalForms.has(legalForm))
    bad("legal_form", `unknown legal form ${legalForm}`);
  const sizeClass = str("size_class", "auto");
  if (sizeClass !== "auto" && !cat.sizeClasses.has(sizeClass))
    bad("size_class", `unknown size class ${sizeClass}`);
  const chart = str("chart");
  if (chart && !cat.charts.has(chart)) bad("chart", `unknown chart ${chart}`);
  const gobdMode = str("gobd_mode", "strict") as GobdMode;
  if (gobdMode !== "strict" && gobdMode !== "relaxed")
    bad("gobd_mode", "must be strict or relaxed");
  const locale = str("locale", "de-DE");
  const reportLocale = str("report_locale", "de-DE");
  for (const [k, v] of [
    ["locale", locale],
    ["report_locale", reportLocale],
  ] as const)
    if (v && !(SUPPORTED_LOCALES as readonly string[]).includes(v)) bad(k, `invalid locale ${v} (supported: ${SUPPORTED_LOCALES.join(", ")})`);

  const fiscalYear = readFiscalYear(raw.fiscal_year, bad);
  const vat = readVat(raw.vat, cat.taxSets, bad);
  const modules = readModules(raw.modules, cat.modules, bad);
  const banks = readBanks(raw.banks, cat.accounts, bad);
  const categories = readCategories(raw.categories, bad);

  const known = new Set<string>(COMPANY_CONFIG_KEYS);
  for (const k of Object.keys(raw))
    if (!known.has(k)) bad(k, "unknown setting");

  if (issues.length) return { ok: false, issues };
  return {
    ok: true,
    value: {
      name,
      legalForm,
      sizeClass,
      chart,
      gobdMode,
      locale,
      reportLocale,
      fiscalYear,
      vat,
      modules,
      banks,
      categories,
    },
  };
}

function readFiscalYear(
  raw: unknown,
  bad: (p: string, m: string) => void,
): FiscalCalendarSettings {
  const fallback: FiscalCalendarSettings = { start: { month: 1, day: 1 } };
  if (raw === undefined) return fallback;
  if (!isObj(raw)) return (bad("fiscal_year", "expected a mapping"), fallback);
  unknownKeys(raw, NESTED_CONFIG_KEYS.fiscal_year, "fiscal_year", bad);
  const start = raw.start ?? "01-01";
  const m = typeof start === "string" ? /^(\d{2})-(\d{2})$/.exec(start) : null;
  if (!m) return (bad("fiscal_year.start", 'must be "MM-DD"'), fallback);
  const s: FiscalCalendarSettings = {
    start: { month: Number(m[1]), day: Number(m[2]) },
  };
  if (raw.first_year !== undefined) {
    const f = raw.first_year;
    if (isObj(f)) unknownKeys(f, NESTED_CONFIG_KEYS.first_year, "fiscal_year.first_year", bad);
    if (!isObj(f) || !isIsoDate(f.start) || !isIsoDate(f.end))
      bad("fiscal_year.first_year", "needs start and end dates (YYYY-MM-DD)");
    else s.firstYear = { start: f.start, end: f.end };
  }
  for (const msg of checkFiscalCalendar(s)) {
    const [path, ...rest] = msg.split(": ");
    bad(path!, rest.join(": "));
  }
  return s;
}

function readVat(
  raw: unknown,
  taxSets: ReadonlySet<string>,
  bad: (p: string, m: string) => void,
): VatSetting[] {
  if (raw === undefined)
    return (bad("vat", "required (use enabled: false for no VAT)"), []);
  const list = Array.isArray(raw) ? raw : [raw];
  const out: VatSetting[] = [];
  list.forEach((v: unknown, i) => {
    const p = Array.isArray(raw) ? `vat[${i}]` : "vat";
    if (!isObj(v)) return bad(p, "expected a mapping");
    unknownKeys(v, NESTED_CONFIG_KEYS.vat, p, bad);
    if (isObj(v.features)) unknownKeys(v.features, NESTED_CONFIG_KEYS.features, `${p}.features`, bad);
    if (typeof v.enabled !== "boolean")
      bad(`${p}.enabled`, "must be true or false");
    if (!isIsoDate(v.valid_from))
      bad(`${p}.valid_from`, "must be a date (YYYY-MM-DD)");
    const features = isObj(v.features) ? v.features : {};
    const s: VatSetting = {
      validFrom: String(v.valid_from),
      enabled: v.enabled === true,
      dauerfristverlaengerung: v.dauerfristverlaengerung === true,
      sondervorauszahlung: v.sondervorauszahlung === true,
      features: {
        reverseCharge13b: features.reverse_charge_13b === true,
        euSupplies: features.eu_supplies === true,
        oss: features.oss === true,
      },
    };
    if (s.enabled) {
      const tc = v.tax_codes ?? "de-ust";
      if (typeof tc !== "string" || !taxSets.has(tc))
        bad(`${p}.tax_codes`, `unknown tax code file ${String(tc)}`);
      else s.taxCodes = tc;
      if (v.method !== "soll" && v.method !== "ist")
        bad(`${p}.method`, "must be soll or ist");
      else s.method = v.method;
      if (!FILING.includes(v.filing_period as FilingPeriod))
        bad(`${p}.filing_period`, "must be monthly, quarterly or yearly");
      else s.filingPeriod = v.filing_period as FilingPeriod;
      if (s.sondervorauszahlung && !s.dauerfristverlaengerung)
        bad(`${p}.sondervorauszahlung`, "only with dauerfristverlaengerung");
      if (s.sondervorauszahlung && s.filingPeriod !== "monthly")
        bad(`${p}.sondervorauszahlung`, "only for monthly filers");
      // A change takes effect at the start of a VAT period.
      if (
        s.filingPeriod &&
        isIsoDate(s.validFrom) &&
        vatPeriodOf(s.filingPeriod, s.validFrom).start !== s.validFrom
      )
        bad(
          `${p}.valid_from`,
          `must be the first day of a ${s.filingPeriod} VAT period`,
        );
    } else {
      for (const k of ["method", "filing_period", "tax_codes"])
        if (v[k] !== undefined)
          bad(`${p}.${k}`, "not allowed when VAT is disabled");
    }
    if (
      out.length &&
      isIsoDate(s.validFrom) &&
      s.validFrom <= out[out.length - 1]!.validFrom
    )
      bad(`${p}.valid_from`, "must be after the previous entry");
    out.push(s);
  });
  return out;
}

function readModules(
  raw: unknown,
  catalog: ReadonlyMap<string, ModuleInfo>,
  bad: (p: string, m: string) => void,
): Record<string, ModuleSetting> {
  const out: Record<string, ModuleSetting> = {};
  for (const [id, info] of catalog) out[id] = { enabled: info.defaultEnabled };
  if (raw === undefined) return out;
  if (!isObj(raw)) return (bad("modules", "expected a mapping"), out);
  for (const [id, v] of Object.entries(raw)) {
    if (!catalog.has(id)) {
      bad(`modules.${id}`, "unknown module");
      continue;
    }
    if (isObj(v)) unknownKeys(v, NESTED_CONFIG_KEYS.module, `modules.${id}`, bad);
    if (!isObj(v) || typeof v.enabled !== "boolean") {
      bad(`modules.${id}`, "needs enabled: true or false");
      continue;
    }
    const s: ModuleSetting = { enabled: v.enabled };
    if (v.valid_from !== undefined) {
      if (!isIsoDate(v.valid_from))
        bad(`modules.${id}.valid_from`, "must be a date (YYYY-MM-DD)");
      else s.validFrom = v.valid_from;
    }
    out[id] = s;
  }
  for (const [id, s] of Object.entries(out)) {
    if (!s.enabled) continue;
    for (const dep of catalog.get(id)?.requires ?? []) {
      const d = out[dep];
      if (!d?.enabled) bad(`modules.${id}`, `needs module ${dep}`);
      // The dependency must be on whenever this module is: a missing valid_from means "always".
      else if (d.validFrom && (!s.validFrom || d.validFrom > s.validFrom))
        bad(`modules.${id}`, `needs module ${dep}, which is only enabled from ${d.validFrom}`);
    }
  }
  return out;
}

function readBanks(
  raw: unknown,
  accounts: ReadonlySet<string> | undefined,
  bad: (p: string, m: string) => void,
): BankSetting[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return (bad("banks", "expected a list"), []);
  const out: BankSetting[] = [];
  const ids = new Set<string>();
  raw.forEach((b: unknown, i) => {
    const p = `banks[${i}]`;
    if (!isObj(b)) return bad(p, "expected a mapping");
    unknownKeys(b, NESTED_CONFIG_KEYS.bank, p, bad);
    if (isObj(b.sync)) unknownKeys(b.sync, NESTED_CONFIG_KEYS.sync, `${p}.sync`, bad);
    if (typeof b.id !== "string" || !/^[a-z0-9-]+$/.test(b.id))
      bad(`${p}.id`, "lower case letters, digits and -");
    else if (ids.has(b.id)) bad(`${p}.id`, `duplicate bank id ${b.id}`);
    ids.add(String(b.id));
    if (typeof b.bank !== "string") bad(`${p}.bank`, "required");
    if (typeof b.account !== "string" || !/^\d+$/.test(b.account))
      bad(`${p}.account`, "must be a quoted account number");
    else if (accounts && !accounts.has(b.account))
      bad(`${p}.account`, `account ${b.account} is not in the chart`);
    const connector = b.connector ?? "file";
    if (
      connector !== "fints" &&
      connector !== "aqbanking" &&
      connector !== "file"
    )
      bad(`${p}.connector`, "must be fints, aqbanking or file");
    const s: BankSetting = {
      id: String(b.id),
      bank: String(b.bank),
      account: String(b.account),
      connector: connector as BankSetting["connector"],
    };
    if (b.iban !== undefined) {
      if (typeof b.iban !== "string" || !isValidIban(b.iban))
        bad(`${p}.iban`, "invalid IBAN");
      else s.iban = b.iban.replace(/\s+/g, "").toUpperCase();
    }
    if (isObj(b.sync)) {
      s.sync = { onStart: b.sync.on_start === true };
      if (typeof b.sync.every_hours === "number")
        s.sync.everyHours = b.sync.every_hours;
    }
    out.push(s);
  });
  return out;
}

/** The VAT setting in force on `date`, or a disabled setting before the first entry. */
export function vatAt(
  config: Pick<CompanyConfig, "vat">,
  date: IsoDate,
): VatSetting {
  let found: VatSetting | undefined;
  for (const v of config.vat) if (v.validFrom <= date) found = v;
  return (
    found ?? {
      validFrom: "0000-01-01",
      enabled: false,
      dauerfristverlaengerung: false,
      sondervorauszahlung: false,
      features: { reverseCharge13b: false, euSupplies: false, oss: false },
    }
  );
}

/** Whether a module is on for a date (a module switched on later is off before its valid_from). */
export function moduleEnabled(
  config: Pick<CompanyConfig, "modules">,
  id: string,
  date?: IsoDate,
): boolean {
  const m = config.modules[id];
  if (!m?.enabled) return false;
  return !(date && m.validFrom && date < m.validFrom);
}
