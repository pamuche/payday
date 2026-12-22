import type { ConfigIssue, SettingField } from "@payday/core";

// Turning the settings schema (PLAN 3.13) into form values and back into a company.yaml-shaped
// object. Validation is NOT done here: the result goes through parseCompanyConfig, the same
// function the server and the file import use.

export type FormValue = string | boolean | FormValues | undefined;
export interface FormValues {
  [key: string]: FormValue;
}

/** A group with no own `required` whose fields are all required is optional as a whole (e.g. Rumpfgeschäftsjahr). */
export function isOptionalGroup(f: SettingField): boolean {
  return f.type.kind === "group" && !f.required && f.type.fields.every((c) => c.required);
}

/** Start values: defaults, `false` for booleans, empty text; optional groups start switched off. */
export function initialValues(fields: readonly SettingField[]): FormValues {
  const out: FormValues = {};
  for (const f of fields) {
    switch (f.type.kind) {
      case "group":
        out[f.key] = isOptionalGroup(f) ? undefined : initialValues(f.type.fields);
        break;
      case "bool":
        out[f.key] = typeof f.default === "boolean" ? f.default : false;
        break;
      case "list":
      case "map":
        break; // banks and modules have their own screens
      default:
        out[f.key] = typeof f.default === "string" ? f.default : "";
    }
  }
  return out;
}

/** Whether a field is shown, given the values of its siblings (`when`). */
export function isVisible(f: SettingField, siblings: FormValues): boolean {
  return !f.when || siblings[f.when.key] === f.when.equals;
}

/** The values as company.yaml would hold them: hidden fields and empty optional texts left out. */
export function toRaw(fields: readonly SettingField[], values: FormValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (!isVisible(f, values)) continue;
    const v = values[f.key];
    if (v === undefined) continue;
    if (f.type.kind === "group") {
      if (typeof v === "object") out[f.key] = toRaw(f.type.fields, v);
    } else if (typeof v === "string") {
      if (v !== "" || f.required) out[f.key] = v;
    } else out[f.key] = v;
  }
  return out;
}

/** Set a value by dotted path, returning a new object. */
export function setPath(values: FormValues, path: string, value: FormValue): FormValues {
  const [head, ...rest] = path.split(".") as [string, ...string[]];
  if (rest.length === 0) return { ...values, [head]: value };
  const child = values[head];
  return { ...values, [head]: setPath(typeof child === "object" ? child : {}, rest.join("."), value) };
}

/** Issues for one field path (exact) and the issues under a section's top-level keys. */
export function issuesAt(issues: readonly ConfigIssue[], path: string): ConfigIssue[] {
  return issues.filter((i) => i.path === path);
}

export function issuesUnder(issues: readonly ConfigIssue[], keys: readonly string[]): ConfigIssue[] {
  return issues.filter((i) => keys.some((k) => i.path === k || i.path.startsWith(`${k}.`) || i.path.startsWith(`${k}[`)));
}

/** The inverse of toRaw: form values from a stored company.yaml object (missing values get their start value). */
export function fromRaw(fields: readonly SettingField[], raw: Record<string, unknown>): FormValues {
  const out = initialValues(fields);
  for (const f of fields) {
    const v = raw[f.key];
    if (v === undefined || v === null) continue;
    if (f.type.kind === "group") {
      if (typeof v === "object" && !Array.isArray(v)) out[f.key] = fromRaw(f.type.fields, v as Record<string, unknown>);
    } else if (f.type.kind === "bool") {
      if (typeof v === "boolean") out[f.key] = v;
    } else if (f.type.kind !== "list" && f.type.kind !== "map" && f.type.kind !== "text_list") {
      out[f.key] = String(v);
    }
  }
  return out;
}
