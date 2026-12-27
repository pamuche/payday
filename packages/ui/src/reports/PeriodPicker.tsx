import { DateInput } from "../components/DateInput";
import { useTranslation } from "react-i18next";
import { useFiscalYear } from "../fiscal-year";
import { periodsOf } from "./period";

// A period inside the selected fiscal year: whole year, quarter, month or a custom range.

export interface Range {
  from: string;
  to: string;
}

const INPUT = "min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text";

export function PeriodPicker({ value, onChange }: { value: Range | undefined; onChange: (r: Range) => void }) {
  const { t, i18n } = useTranslation();
  // The fiscal year is chosen in the top bar (pill); here only the period inside it.
  const { current: fy, years } = useFiscalYear();
  // "Alle Jahre": the whole period, or one fiscal year of it.
  const periods: (ReturnType<typeof periodsOf>[number] & { label?: string })[] = !fy
    ? []
    : fy.all
      ? [
          { id: "year", kind: "year", from: fy.start, to: fy.end },
          ...[...years].sort((a, b) => (a.start < b.start ? -1 : 1)).map((y) => ({ id: `fy${y.start}`, kind: "year" as const, from: y.start, to: y.end, label: y.label })),
        ]
      : periodsOf(fy);
  const current = periods.find((p) => value && p.from === value.from && p.to === value.to);
  const monthName = (n: number) => new Date(Date.UTC(2000, n - 1, 1)).toLocaleString(i18n.language === "en" ? "en" : "de", { month: "long", timeZone: "UTC" });
  const label = (p: (typeof periods)[number]) =>
    p.label ? t("journal.fiscalYear", { label: p.label }) : p.kind === "year" ? (fy?.all ? t("reports.allYears") : t("reports.wholeYear")) : p.kind === "quarter" ? t("reports.quarter", { n: p.n }) : `${monthName(p.n!)} ${p.from.slice(0, 4)}`;

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <select
        data-testid="period"
        aria-label={t("reports.period")}
        className={INPUT}
        value={current?.id ?? "custom"}
        onChange={(e) => {
          const p = periods.find((x) => x.id === e.target.value);
          if (p) onChange({ from: p.from, to: p.to });
        }}
      >
        {periods.map((p) => (
          <option key={p.id} value={p.id}>
            {label(p)}
          </option>
        ))}
        <option value="custom" disabled>
          {t("reports.custom")}
        </option>
      </select>
      {fy && value && (
        <>
          <DateInput
            data-testid="period-from"
            aria-label={t("journal.filter.from")}
            className={INPUT}
            min={fy.start}
            max={fy.end}
            value={value.from}
            onChange={(e) => e.target.value && onChange({ from: e.target.value, to: value.to < e.target.value ? e.target.value : value.to })}
          />
          <span className="text-muted">–</span>
          <DateInput
            data-testid="period-to"
            aria-label={t("journal.filter.to")}
            className={INPUT}
            min={value.from}
            max={fy.end}
            value={value.to}
            onChange={(e) => e.target.value && onChange({ from: value.from, to: e.target.value })}
          />
        </>
      )}
    </div>
  );
}
