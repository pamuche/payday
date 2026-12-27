import { DateInput } from "../components/DateInput";
import { issueText } from "../issues";
import type { ConfigIssue, SettingField } from "@payday/core";
import { useTranslation } from "react-i18next";
import {
  issuesAt,
  initialValues,
  isOptionalGroup,
  isVisible,
  type FormValue,
  type FormValues,
} from "./schemaForm";

// Form fields generated from the settings schema (PLAN 3.13). Used by the setup wizard and,
// later, the settings screens.

export type CatalogOptions = Record<
  string,
  readonly { value: string; label: string }[]
>;

interface Props {
  fields: readonly SettingField[];
  values: FormValues;
  onChange: (path: string, value: FormValue) => void;
  issues: readonly ConfigIssue[];
  options: CatalogOptions;
  prefix?: string;
  /** Top-level groups without frame and heading: the surrounding panel already names them. */
  flat?: boolean;
}

const INPUT =
  "min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text";

export function SchemaFields({
  fields,
  values,
  onChange,
  issues,
  options,
  prefix = "",
  flat = false,
}: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  return (
    <div className="flex flex-col gap-3">
      {fields
        .filter((f) => isVisible(f, values))
        .map((f) => {
          const path = prefix + f.key;
          const id = `f-${path.replace(/\W/g, "-")}`;
          const v = values[f.key];
          const label = f.label[lang];
          const help = f.help?.[lang];
          const errs = issuesAt(issues, path);
          const errorBox = errs.length > 0 && (
            <p id={`${id}-err`} className="text-sm text-danger">
              {errs.map((e) => issueText(t, e)).join("; ")}
            </p>
          );
          const describedBy =
            [help ? `${id}-help` : "", errs.length ? `${id}-err` : ""]
              .filter(Boolean)
              .join(" ") || undefined;
          const helpText = help && (
            <p id={`${id}-help`} className="text-xs text-muted">
              {help}
            </p>
          );

          if (f.type.kind === "group") {
            const optional = isOptionalGroup(f);
            if (flat && !optional)
              return typeof v === "object" ? (
                <div key={path} className="flex flex-col gap-2">
                  {helpText}
                  <SchemaFields
                    fields={f.type.fields}
                    values={v}
                    onChange={onChange}
                    issues={issues}
                    options={options}
                    prefix={`${path}.`}
                  />
                  {errorBox}
                </div>
              ) : null;
            return (
              <fieldset
                key={path}
                className="flex flex-col gap-2 rounded-sm border border-border p-3"
              >
                <legend className="px-1 text-sm font-semibold">{label}</legend>
                {helpText}
                {optional && (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      data-testid={`${id}-on`}
                      checked={v !== undefined}
                      onChange={(e) =>
                        onChange(
                          path,
                          e.target.checked
                            ? initialValues(
                                (f.type as { fields: readonly SettingField[] })
                                  .fields,
                              )
                            : undefined,
                        )
                      }
                    />
                    {t("setup.useOptional", { name: label })}
                  </label>
                )}
                {typeof v === "object" && (
                  <SchemaFields
                    fields={f.type.fields}
                    values={v}
                    onChange={onChange}
                    issues={issues}
                    options={options}
                    prefix={`${path}.`}
                  />
                )}
                {errorBox}
              </fieldset>
            );
          }
          if (
            f.type.kind === "list" ||
            f.type.kind === "map" ||
            f.type.kind === "text_list"
          )
            return null;
          if (f.type.kind === "bool")
            return (
              <div key={path} className="flex flex-col gap-1">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    id={id}
                    type="checkbox"
                    checked={v === true}
                    aria-describedby={describedBy}
                    onChange={(e) => onChange(path, e.target.checked)}
                  />
                  {label}
                </label>
                {helpText}
                {errorBox}
              </div>
            );

          let control;
          const str = typeof v === "string" ? v : "";
          if (f.type.kind === "enum" || f.type.kind === "ref") {
            const opts =
              f.type.kind === "enum"
                ? f.type.values.map((x) => ({
                    value: x,
                    label: t(`enum.${x}`, { defaultValue: x }),
                  }))
                : (options[f.type.catalog] ?? []);
            control = (
              <select
                id={id}
                value={str}
                aria-describedby={describedBy}
                aria-invalid={errs.length > 0}
                onChange={(e) => onChange(path, e.target.value)}
                className={INPUT}
              >
                {!f.default && <option value="">{t("setup.choose")}</option>}
                {opts.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            );
          } else {
            control =
              f.type.kind === "date" ? (
                <DateInput
                  id={id}
                  value={str}
                  aria-describedby={describedBy}
                  aria-invalid={errs.length > 0}
                  required={f.required}
                  onChange={(e) => onChange(path, e.target.value)}
                  className={INPUT}
                />
              ) : (
                <input
                  id={id}
                  type="text"
                  value={str}
                  placeholder={
                    f.type.kind === "month_day" ? "MM-TT" : undefined
                  }
                  aria-describedby={describedBy}
                  aria-invalid={errs.length > 0}
                  required={f.required}
                  onChange={(e) => onChange(path, e.target.value)}
                  className={INPUT}
                />
              );
          }
          return (
            <div key={path} className="flex flex-col gap-1">
              <label htmlFor={id} className="text-sm text-muted">
                {label}
                {f.required && <span aria-hidden="true"> *</span>}
              </label>
              {control}
              {helpText}
              {errorBox}
            </div>
          );
        })}
    </div>
  );
}
