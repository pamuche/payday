import { APPEARANCE_VALUES, SUPPORTED_LOCALES, type ConfigCatalog } from "./config.js";

// Description of every setting in company.yaml (PLAN 3.13). The settings screens are generated
// from it; tests check that it matches parseCompanyConfig exactly, so screen and file import
// accept and refuse the same values.

export type Text = { de: string; en: string };

export type FieldType =
  | { kind: "text" }
  | { kind: "bool" }
  | { kind: "date" }
  | { kind: "month_day" }
  | { kind: "enum"; values: readonly string[] }
  /** Allowed values come from the data files or registries (legal forms, charts, …). */
  | {
      kind: "ref";
      catalog: keyof Omit<ConfigCatalog, "accounts"> | "sizeClassesOrAuto";
    }
  | { kind: "group"; fields: readonly SettingField[] }
  | { kind: "list"; item: readonly SettingField[] }
  /** A list of plain texts (e.g. the allowed values of a category). */
  | { kind: "text_list" }
  | { kind: "map"; catalog: "modules"; value: readonly SettingField[] };

export interface SettingField {
  key: string;
  type: FieldType;
  label: Text;
  help?: Text;
  default?: string | boolean;
  required?: boolean;
  /** Changes take effect from a date (valid_from); the screen asks "ab wann?". */
  dated?: boolean;
  /** Only owners and admins may change it. All company settings are admin-only for now. */
  adminOnly?: boolean;
  /** Only shown/allowed when the sibling field has this value. */
  when?: { key: string; equals: string | boolean };
  /** Screen section. */
  section:
    | "company"
    | "books"
    | "fiscal_year"
    | "vat"
    | "modules"
    | "banks"
    | "categories"
    | "display"
    | "appearance";
}

const t = (de: string, en: string): Text => ({ de, en });

export const COMPANY_SETTINGS: readonly SettingField[] = [
  {
    key: "name",
    type: { kind: "text" },
    label: t("Firmenname", "Company name"),
    required: true,
    section: "company",
  },
  {
    key: "legal_form",
    type: { kind: "ref", catalog: "legalForms" },
    label: t("Rechtsform", "Legal form"),
    required: true,
    section: "company",
  },
  {
    key: "size_class",
    type: { kind: "ref", catalog: "sizeClassesOrAuto" },
    label: t("Größenklasse", "Size class"),
    help: t(
      "„auto“ berechnet sie aus den Schwellenwerten (§ 267 HGB).",
      '"auto" computes it from the thresholds (§ 267 HGB).',
    ),
    default: "auto",
    section: "company",
  },
  {
    key: "chart",
    type: { kind: "ref", catalog: "charts" },
    label: t("Kontenrahmen", "Chart of accounts"),
    required: true,
    section: "books",
  },
  {
    key: "gobd_mode",
    type: { kind: "enum", values: ["strict", "relaxed"] },
    label: t("GoBD-Modus", "GoBD mode"),
    help: t(
      "Streng: gebuchte Buchungen nur per Storno korrigierbar. Locker: Ändern und Löschen erlaubt.",
      "Strict: posted entries can only be reversed. Relaxed: edits and deletes allowed.",
    ),
    default: "strict",
    section: "books",
  },
  {
    key: "locale",
    type: { kind: "enum", values: SUPPORTED_LOCALES },
    label: t("Sprache", "Language"),
    default: "de-DE",
    section: "display",
  },
  {
    key: "report_locale",
    type: { kind: "enum", values: SUPPORTED_LOCALES },
    label: t("Sprache der Berichte", "Report language"),
    help: t(
      "Bilanz und GuV sind gesetzlich auf Deutsch (§ 244 HGB).",
      "Bilanz and GuV are legally German (§ 244 HGB).",
    ),
    default: "de-DE",
    section: "display",
  },
  {
    key: "appearance",
    type: {
      kind: "group",
      fields: [
        { key: "palette", type: { kind: "enum", values: APPEARANCE_VALUES.palette }, label: t("Farbpalette", "Colour palette"), section: "appearance" },
        { key: "mode", type: { kind: "enum", values: APPEARANCE_VALUES.mode }, label: t("Hell / Dunkel", "Light / dark"), section: "appearance" },
        { key: "rows", type: { kind: "enum", values: APPEARANCE_VALUES.rows }, label: t("Zeilen in Buchungslisten", "Rows in booking lists"), section: "appearance" },
        { key: "amounts", type: { kind: "enum", values: APPEARANCE_VALUES.amounts }, label: t("Soll und Haben", "Debit and credit"), section: "appearance" },
      ],
    },
    label: t("Darstellung", "Appearance"),
    section: "appearance",
  },
  {
    key: "fiscal_year",
    type: {
      kind: "group",
      fields: [
        {
          key: "start",
          type: { kind: "month_day" },
          label: t("Beginn des Geschäftsjahres", "Fiscal year starts"),
          default: "01-01",
          section: "fiscal_year",
        },
        {
          key: "first_year",
          type: {
            kind: "group",
            fields: [
              {
                key: "start",
                type: { kind: "date" },
                label: t("Beginn", "Start"),
                required: true,
                section: "fiscal_year",
              },
              {
                key: "end",
                type: { kind: "date" },
                label: t("Ende", "End"),
                required: true,
                section: "fiscal_year",
              },
            ],
          },
          label: t("Rumpfwirtschaftsjahr", "Short first year"),
          section: "fiscal_year",
        },
      ],
    },
    label: t("Geschäftsjahr", "Fiscal year"),
    section: "fiscal_year",
  },
  {
    key: "vat",
    type: {
      kind: "group",
      fields: [
        {
          key: "enabled",
          type: { kind: "bool" },
          label: t("Umsatzsteuerpflichtig", "Subject to VAT"),
          help: t(
            "Aus lassen für Kleinunternehmer (§ 19 UStG) oder nur steuerfreie Umsätze, z. B. Wohnungsvermietung. Dann gibt es keine Steuerfelder.",
            "Leave off for small businesses (§ 19 UStG) or only tax-exempt sales, e.g. letting flats. Then there are no tax fields.",
          ),
          required: true,
          section: "vat",
        },
        {
          key: "valid_from",
          type: { kind: "date" },
          label: t("Gültig ab", "Valid from"),
          help: t("Meist der Beginn des ersten Geschäftsjahres.", "Usually the start of the first fiscal year."),
          required: true,
          section: "vat",
        },
        {
          key: "method",
          type: { kind: "enum", values: ["soll", "ist"] },
          label: t("Versteuerung", "Taxation method"),
          help: t(
            "Soll: Steuer fällt mit der Rechnung an (Regelfall). Ist: erst mit der Zahlung, nur auf Antrag (§ 20 UStG).",
            "Soll: tax is due with the invoice (normal case). Ist: only when paid, on application (§ 20 UStG).",
          ),
          default: "soll",
          required: true,
          when: { key: "enabled", equals: true },
          section: "vat",
        },
        {
          key: "filing_period",
          type: { kind: "enum", values: ["monthly", "quarterly", "yearly"] },
          label: t("Voranmeldungszeitraum", "Filing period"),
          help: t(
            "Im Gründungsjahr und im Folgejahr monatlich; danach nach der Steuer des Vorjahres.",
            "Monthly in the year of founding and the year after; then by last year's tax.",
          ),
          default: "monthly",
          required: true,
          when: { key: "enabled", equals: true },
          section: "vat",
        },
        {
          key: "tax_codes",
          type: { kind: "ref", catalog: "taxSets" },
          label: t("Steuerschlüssel-Datei", "Tax code file"),
          default: "de-ust",
          when: { key: "enabled", equals: true },
          section: "vat",
        },
        {
          key: "dauerfristverlaengerung",
          type: { kind: "bool" },
          label: t("Dauerfristverlängerung", "Filing extension"),
          default: false,
          when: { key: "enabled", equals: true },
          section: "vat",
        },
        {
          key: "sondervorauszahlung",
          type: { kind: "bool" },
          label: t("Sondervorauszahlung", "Special prepayment"),
          default: false,
          when: { key: "dauerfristverlaengerung", equals: true },
          section: "vat",
        },
        {
          key: "features",
          type: {
            kind: "group",
            fields: [
              {
                key: "reverse_charge_13b",
                type: { kind: "bool" },
                label: t("§ 13b Reverse Charge", "§ 13b reverse charge"),
                default: false,
                section: "vat",
              },
              {
                key: "eu_supplies",
                type: { kind: "bool" },
                label: t(
                  "EU-Lieferungen und -Erwerbe",
                  "EU supplies and acquisitions",
                ),
                default: false,
                section: "vat",
              },
              {
                key: "oss",
                type: { kind: "bool" },
                label: t("One-Stop-Shop", "One-stop shop"),
                default: false,
                section: "vat",
              },
            ],
          },
          label: t("Steuerfälle", "Tax cases"),
          when: { key: "enabled", equals: true },
          section: "vat",
        },
      ],
    },
    label: t("Umsatzsteuer", "VAT"),
    required: true,
    dated: true,
    section: "vat",
  },
  {
    key: "modules",
    type: {
      kind: "map",
      catalog: "modules",
      value: [
        {
          key: "enabled",
          type: { kind: "bool" },
          label: t("Aktiv", "Enabled"),
          required: true,
          section: "modules",
        },
        {
          key: "valid_from",
          type: { kind: "date" },
          label: t("Aktiv ab", "Enabled from"),
          section: "modules",
        },
      ],
    },
    label: t("Module", "Modules"),
    section: "modules",
  },
  {
    key: "banks",
    type: {
      kind: "list",
      item: [
        {
          key: "id",
          type: { kind: "text" },
          label: t("Kennung", "Id"),
          required: true,
          section: "banks",
        },
        {
          key: "bank",
          type: { kind: "text" },
          label: t("Bank", "Bank"),
          required: true,
          section: "banks",
        },
        {
          key: "iban",
          type: { kind: "text" },
          label: t("IBAN", "IBAN"),
          section: "banks",
        },
        {
          key: "account",
          type: { kind: "text" },
          label: t("Konto im Kontenrahmen", "Ledger account"),
          required: true,
          section: "banks",
        },
        {
          key: "connector",
          type: { kind: "enum", values: ["fints", "aqbanking", "file"] },
          label: t("Anbindung", "Connection"),
          default: "file",
          section: "banks",
        },
        {
          key: "sync",
          type: {
            kind: "group",
            fields: [
              {
                key: "on_start",
                type: { kind: "bool" },
                label: t("Beim Start abrufen", "Fetch on start"),
                default: false,
                section: "banks",
              },
              {
                key: "every_hours",
                type: { kind: "text" },
                label: t("Alle … Stunden", "Every … hours"),
                section: "banks",
              },
            ],
          },
          label: t("Abruf", "Fetching"),
          section: "banks",
        },
      ],
    },
    label: t("Bankkonten", "Bank accounts"),
    section: "banks",
  },
  {
    key: "categories",
    type: {
      kind: "list",
      item: [
        { key: "id", type: { kind: "text" }, label: t("Kennung", "Id"), required: true, section: "categories" },
        { key: "name", type: { kind: "text" }, label: t("Name", "Name"), required: true, section: "categories" },
        {
          key: "values",
          type: { kind: "text_list" },
          label: t("Erlaubte Werte", "Allowed values"),
          help: t("Leer lassen für freien Text.", "Leave empty for free text."),
          section: "categories",
        },
        { key: "active_from", type: { kind: "date" }, label: t("Aktiv ab", "Active from"), section: "categories" },
        { key: "active_to", type: { kind: "date" }, label: t("Aktiv bis", "Active until"), section: "categories" },
      ],
    },
    label: t("Buchungskategorien (höchstens 5)", "Booking categories (at most 5)"),
    section: "categories",
  },
].map((f) => ({ adminOnly: true, ...f }) as SettingField);
