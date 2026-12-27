import { useTranslation } from "react-i18next";

/** The one search field of a list (journal, Kontoblatt, SuSa): every word must match. */
export function SearchField({ value, onChange, testId, placeholder }: { value: string; onChange: (v: string) => void; testId: string; placeholder?: string }) {
  const { t } = useTranslation();
  const label = placeholder ?? t("journal.filter.all");
  return (
    <input
      data-testid={testId}
      type="search"
      aria-label={label}
      placeholder={label}
      className="min-h-9 w-64 max-w-full rounded-sm border border-border-strong bg-surface px-2 text-sm text-text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
