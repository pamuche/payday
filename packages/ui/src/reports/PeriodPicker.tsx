import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ledgerApi } from "../api/client";
import { Button } from "../components/ui";
import { addDays, periodsOf } from "./period";

// Fiscal year (‹ ›) and a period inside it: whole year, quarter, month or a custom range.

export interface Range {
  from: string;
  to: string;
}

const INPUT = "min-h-9 rounded-sm border border-border-strong bg-surface px-2 text-text";

export function PeriodPicker({ companyId, value, onChange }: { companyId: string; value: Range | undefined; onChange: (r: Range) => void }) {
  const { t, i18n } = useTranslation();
  const api = useMemo(() => ledgerApi(companyId), [companyId]);
  const anchor = value?.from ?? new Date().toISOString().slice(0, 10);
  const fy = useQuery({ queryKey: ["fiscal-year", companyId, anchor], queryFn: () => api.fiscalYear(anchor) });
  const periods = fy.data ? periodsOf(fy.data) : [];
  const current = periods.find((p) => value && p.from === value.from && p.to === value.to);
  const monthName = (n: number) => new Date(Date.UTC(2000, n - 1, 1)).toLocaleString(i18n.language === "en" ? "en" : "de", { month: "long", timeZone: "UTC" });
  const label = (p: (typeof periods)[number]) =>
    p.kind === "year" ? t("reports.wholeYear") : p.kind === "quarter" ? t("reports.quarter", { n: p.n }) : `${monthName(p.n!)} ${p.from.slice(0, 4)}`;
  const goYear = async (date: string) => {
    const next = await api.fiscalYear(date);
    onChange({ from: next.start, to: next.end });
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button aria-label={t("journal.prevYear")} data-testid="fy-prev" disabled={!fy.data} onClick={() => fy.data && goYear(addDays(fy.data.start, -1))}>
        ‹
      </Button>
      <span data-testid="fy-label" className="num min-w-20 text-center">
        {fy.data ? t("journal.fiscalYear", { label: fy.data.label }) : "…"}
      </span>
      <Button aria-label={t("journal.nextYear")} data-testid="fy-next" disabled={!fy.data} onClick={() => fy.data && goYear(addDays(fy.data.end, 1))}>
        ›
      </Button>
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
      {fy.data && value && (
        <>
          <input
            data-testid="period-from"
            type="date"
            aria-label={t("journal.filter.from")}
            className={INPUT}
            min={fy.data.start}
            max={fy.data.end}
            value={value.from}
            onChange={(e) => e.target.value && onChange({ from: e.target.value, to: value.to < e.target.value ? e.target.value : value.to })}
          />
          <span className="text-muted">–</span>
          <input
            data-testid="period-to"
            type="date"
            aria-label={t("journal.filter.to")}
            className={INPUT}
            min={value.from}
            max={fy.data.end}
            value={value.to}
            onChange={(e) => e.target.value && onChange({ from: value.from, to: e.target.value })}
          />
        </>
      )}
    </div>
  );
}

/** The whole fiscal year of today, once known. */
export function useDefaultRange(companyId: string): Range | undefined {
  const api = useMemo(() => ledgerApi(companyId), [companyId]);
  const d = new Date().toISOString().slice(0, 10);
  const fy = useQuery({ queryKey: ["fiscal-year", companyId, d], queryFn: () => api.fiscalYear(d) });
  return fy.data ? { from: fy.data.start, to: fy.data.end } : undefined;
}
