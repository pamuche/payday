import { activeCategories, type CategorySetting } from "@payday/core";
import { useTranslation } from "react-i18next";

// Booking categories (C14) in a booking form: one field per category active on the date;
// a list of allowed values becomes a select, otherwise free text.

const INPUT = "min-h-9 w-full rounded-sm border border-border-strong bg-surface px-2 text-text";

export function CategoryFields({
  categories,
  date,
  values,
  onChange,
  testId = "cat",
}: {
  categories: readonly CategorySetting[];
  date: string;
  values: Readonly<Record<string, string>>;
  onChange: (values: Record<string, string>) => void;
  testId?: string;
}) {
  const { t } = useTranslation();
  const active = activeCategories(categories, date);
  if (active.length === 0) return null;
  const set = (id: string, v: string) => onChange({ ...values, [id]: v });
  return (
    <fieldset className="grid gap-3 sm:grid-cols-2" data-testid={`${testId}-fields`}>
      <legend className="sr-only">{t("categories.title")}</legend>
      {active.map((c) => (
        <label key={c.id} className="flex flex-col gap-1 text-sm text-muted">
          {c.name}
          {c.values ? (
            <select data-testid={`${testId}-${c.id}`} className={INPUT} value={values[c.id] ?? ""} onChange={(e) => set(c.id, e.target.value)}>
              <option value="">{t("categories.none")}</option>
              {/* a value no longer in the list stays visible until it is changed */}
              {values[c.id] && !c.values.includes(values[c.id]!) && <option value={values[c.id]}>{values[c.id]}</option>}
              {c.values.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          ) : (
            <input data-testid={`${testId}-${c.id}`} className={INPUT} maxLength={100} value={values[c.id] ?? ""} onChange={(e) => set(c.id, e.target.value)} />
          )}
        </label>
      ))}
    </fieldset>
  );
}

/** Only the filled values, trimmed. */
export function filledCategories(values: Readonly<Record<string, string>>): Record<string, string> | undefined {
  const out = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
  return Object.keys(out).length ? out : undefined;
}

/** The category without its active period (filters, and values kept from an earlier period). */
export function alwaysActive(c: CategorySetting): CategorySetting {
  return { id: c.id, name: c.name, ...(c.values ? { values: c.values } : {}) };
}
