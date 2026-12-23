import { useTranslation } from "react-i18next";
import { MARK_NAMES } from "../theme/marks";

// Account colour (B2): none or one of the theme's marks, as a row of swatches (radio group).
export function ColorPicker({ value, onChange, testId }: { value: string | null; onChange: (c: string | null) => void; testId?: string }) {
  const { t } = useTranslation();
  const options: (string | null)[] = [null, ...MARK_NAMES];
  return (
    <div role="radiogroup" aria-label={t("color.label")} data-testid={testId} className="flex flex-wrap gap-1">
      {options.map((c) => (
        <button
          key={c ?? "none"}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={t(`color.${c ?? "none"}`)}
          title={t(`color.${c ?? "none"}`)}
          data-testid={`${testId ?? "color"}-${c ?? "none"}`}
          onClick={() => onChange(c)}
          style={c ? { backgroundColor: `var(--pd-mark-${c}-strong)` } : undefined}
          className={`h-6 w-6 rounded-sm border ${value === c ? "border-text ring-2 ring-accent" : "border-border-strong"} ${c ? "" : "bg-surface text-xs text-muted"}`}
        >
          {c ? "" : "–"}
        </button>
      ))}
    </div>
  );
}
