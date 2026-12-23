import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ledgerApi, type FiscalYearListDto } from "./api/client";
import { useCompany } from "./company";

// The fiscal year in use (header pill). Journal, SuSa and Kontoblatt work inside it.
// Remembered per company in this browser; the default is the year of today.

interface FiscalYearState {
  years: FiscalYearListDto[];
  current: FiscalYearListDto | undefined;
  select: (start: string) => void;
  /** Switch to the year containing `date` (e.g. a bookmarked report period). */
  selectDate: (date: string) => void;
}

const Ctx = createContext<FiscalYearState | undefined>(undefined);
const key = (companyId: string) => `payday.fiscalYear.${companyId}`;
const today = () => new Date().toISOString().slice(0, 10);

export function FiscalYearProvider({ children }: { children: ReactNode }) {
  const { current: company } = useCompany();
  const id = company?.id;
  const years = useQuery({
    queryKey: ["fiscal-years", id],
    queryFn: () => ledgerApi(id!).fiscalYears(today()),
    enabled: !!id,
  });
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const list = years.data ?? [];
  const stored = id ? (chosen[id] ?? localStorage.getItem(key(id)) ?? undefined) : undefined;
  const t = today();
  const current = list.find((y) => y.start === stored) ?? list.find((y) => y.start <= t && t <= y.end) ?? list[0];
  const select = (start: string) => {
    if (!id) return;
    localStorage.setItem(key(id), start);
    setChosen((o) => ({ ...o, [id]: start }));
  };
  const selectDate = (date: string) => {
    const y = list.find((x) => x.start <= date && date <= x.end);
    if (y && y.start !== current?.start) select(y.start);
  };
  return <Ctx.Provider value={{ years: list, current, select, selectDate }}>{children}</Ctx.Provider>;
}

export function useFiscalYear(): FiscalYearState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useFiscalYear outside FiscalYearProvider");
  return c;
}

/**
 * A report period from the URL inside the selected year, else the whole year. A URL period in
 * another year (bookmark, link) switches the year once.
 */
export function useYearRange(url: { from?: string | undefined; to?: string | undefined }): { from: string; to: string } | undefined {
  const { current, selectDate, years } = useFiscalYear();
  const synced = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!url.from || !years.length || synced.current === url.from) return;
    synced.current = url.from;
    selectDate(url.from);
  }, [url.from, years.length]);
  if (!current) return undefined;
  if (url.from && url.to && url.from >= current.start && url.to <= current.end) return { from: url.from, to: url.to };
  return { from: current.start, to: current.end };
}

/** The pill in the top bar: "GJ 2026 ▾"; a click opens the list of years. */
export function FiscalYearPill() {
  const { t } = useTranslation();
  const { years, current, select } = useFiscalYear();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  if (!current) return null;
  return (
    <div ref={box} className="relative mr-auto">
      <button
        type="button"
        data-testid="fy-pill"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t("fiscalYear.choose")}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-accent bg-accent-soft px-3 text-sm font-semibold text-text hover:bg-accent hover:text-on-accent"
      >
        <span data-testid="fy-label" className="num">{t("journal.fiscalYear", { label: current.label })}</span>
        {current.closed && <span className="text-xs font-normal">· {t("fiscalYear.closed")}</span>}
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <ul
          role="listbox"
          data-testid="fy-list"
          aria-label={t("fiscalYear.choose")}
          className="absolute left-0 top-full z-20 mt-1 min-w-56 rounded-sm border border-border bg-surface py-1 shadow-md"
        >
          {years.map((y) => {
            const active = y.start === current.start;
            return (
              <li key={y.start} role="option" aria-selected={active}>
                <button
                  type="button"
                  data-testid={`fy-option-${y.label}`}
                  onClick={() => {
                    select(y.start);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-sm hover:bg-subtle ${active ? "font-semibold text-accent" : ""}`}
                >
                  <span className="num">{t("journal.fiscalYear", { label: y.label })}</span>
                  <span className="num text-xs text-muted">
                    {y.start} – {y.end}
                    {y.closed ? ` · ${t("fiscalYear.closed")}` : ""}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
