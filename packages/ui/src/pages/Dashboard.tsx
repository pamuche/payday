import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useCompany } from "../company";
import { Notice, PageHeader, Panel } from "../components/ui";
import { ledgerApi } from "../api/client";
import { useFiscalYear } from "../fiscal-year";
import { Amount } from "../components/Amount";
import { formatCents } from "../booking/format";
import { monthlyResults, resultOf, type MonthFigures } from "../overview/figures";

function ServerStatus() {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ["version"],
    queryFn: async () => {
      const r = await fetch("/api/version");
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as { version: string };
    },
  });
  const text = q.isPending ? t("status.loading") : q.isError ? t("status.offline") : t("status.connected", { version: q.data.version });
  return (
    <p data-testid="server-status" className="text-xs text-muted">
      {t("status.server")}: {text}
    </p>
  );
}

const today = () => new Date().toISOString().slice(0, 10);

/** One figure with a comparison line ("Vorjahr: …"). */
function Figure({ label, cents, before, lang, testId }: { label: string; cents: bigint; before?: bigint | undefined; lang: "de" | "en"; testId: string }) {
  const { t } = useTranslation();
  return (
    <div data-testid={testId}>
      <p className="text-xs text-muted">{label}</p>
      <p className="num text-lg font-semibold"><Amount cents={cents} lang={lang} /></p>
      {before !== undefined && (
        <p className="num text-xs text-muted">
          {t("dashboard.lastYear")}: <Amount cents={before} lang={lang} />
        </p>
      )}
    </div>
  );
}

/** Umsatz (bar up) and Kosten (bar down) per month; the Ergebnis as the label. */
function MonthChart({ months, lang }: { months: MonthFigures[]; lang: "de" | "en" }) {
  const { t } = useTranslation();
  const max = months.reduce((m, x) => (x.revenue > m ? x.revenue : x.expense > m ? x.expense : m), 1n);
  const h = (c: bigint) => `${c > 0n ? Number((c * 100n) / max) : 0}%`;
  return (
    <div data-testid="dashboard-months">
      <div className="flex h-40 items-stretch gap-1">
        {months.map((m) => (
          <div key={m.month} className="flex flex-1 flex-col" title={`${m.month}: ${t("dashboard.result")} ${formatCents(m.result, lang)}`}>
            <div className="flex flex-1 items-end"><div className="w-full rounded-t-sm bg-accent" style={{ height: h(m.revenue) }} /></div>
            <div className="h-px bg-border-strong" />
            <div className="flex flex-1 items-start"><div className="w-full rounded-b-sm bg-danger" style={{ height: h(m.expense) }} /></div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1 text-[10px] text-muted">
        {months.map((m) => <span key={m.month} className="flex-1 text-center">{m.month.slice(5)}</span>)}
      </div>
      <p className="mt-2 flex gap-4 text-xs text-muted">
        <span><span className="mr-1 inline-block h-2 w-2 bg-accent" />{t("dashboard.revenue")}</span>
        <span><span className="mr-1 inline-block h-2 w-2 bg-danger" />{t("dashboard.expense")}</span>
      </p>
    </div>
  );
}

export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith("en") ? "en" : "de";
  const { current, loading } = useCompany();
  return (
    <>
      <PageHeader title={t("nav.dashboard")} subtitle={current?.name} />
      <div className="flex max-w-5xl flex-col gap-4">
        {!loading && !current && (
          <Notice>
            {t("company.noneYet")} <Link to="/setup">{t("company.new")}</Link>
          </Notice>
        )}
        {current && <Overview companyId={current.id} lang={lang} />}
        <ServerStatus />
      </div>
    </>
  );
}

function Overview({ companyId, lang }: { companyId: string; lang: "de" | "en" }) {
  const { t } = useTranslation();
  const api = ledgerApi(companyId);
  const { years, current } = useFiscalYear();
  const now = today();
  // "Alle Jahre" in the GJ pill: the overview shows the year containing today
  const year = current && !current.all ? current : (years.find((y) => y.start <= now && now <= y.end) ?? years[0]);
  const prev = year && years.find((y) => y.end < year.start && !years.some((z) => z.end < year.start && z.end > y.end));
  const accounts = useQuery({ queryKey: ["accounts", companyId], queryFn: () => api.accounts() });
  const types = useMemo(() => new Map((accounts.data ?? []).map((a) => [a.number, a.type])), [accounts.data]);
  const typeOf = (a: string) => types.get(a);
  const entries = useQuery({ queryKey: ["entries", companyId, "overview", year?.start], queryFn: () => api.entries({ from: year!.start, to: year!.end }), enabled: !!year });
  const before = useQuery({ queryKey: ["entries", companyId, "overview", prev?.start], queryFn: () => api.entries({ from: prev!.start, to: prev!.end }), enabled: !!prev });
  const drafts = useQuery({ queryKey: ["drafts", companyId], queryFn: api.drafts });
  const money = useQuery({ queryKey: ["money-accounts", companyId], queryFn: api.moneyAccounts });
  const first = years.reduce<string | undefined>((m, y) => (!m || y.start < m ? y.start : m), undefined);
  const balanceTo = year && year.end < now ? year.end : now;
  const susa = useQuery({ queryKey: ["susa", companyId, "overview", first, balanceTo], queryFn: () => api.susa(first!, balanceTo), enabled: !!first && first <= balanceTo });

  if (!year) return <Panel><p className="text-muted">{t("dashboard.noYear")}</p></Panel>;
  const list = entries.data ?? [];
  // the same stretch of last year, for a fair comparison during the year
  const shift = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4)}`;
  const toDate = now < year.end ? now : year.end;
  const ytd = resultOf(list, typeOf, year.start, toDate);
  const ytdBefore = before.data ? resultOf(before.data, typeOf, shift(year.start), shift(toDate)) : undefined;
  const monthStart = `${toDate.slice(0, 7)}-01`;
  const month = resultOf(list, typeOf, monthStart, toDate);
  const monthBefore = before.data ? resultOf(before.data, typeOf, shift(monthStart), shift(toDate)) : undefined;
  const months = monthlyResults(list, typeOf, year.start, year.end);
  const balances = (money.data ?? []).map((a) => ({ a, cents: BigInt(susa.data?.rows.find((r) => r.account === a.number)?.closing ?? "0") }));
  const total = balances.reduce((s, b) => s + b.cents, 0n);
  const latest = [...list].sort((x, y) => (y.date + String(y.number).padStart(9, "0")).localeCompare(x.date + String(x.number).padStart(9, "0"))).slice(0, 5);
  const draftCount = drafts.data?.length ?? 0;

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Panel>
        <h2 className="mb-2 font-medium">{t("dashboard.banks")}</h2>
        <table data-testid="dashboard-banks" className="w-full text-sm">
          <tbody>
            {balances.map(({ a, cents }) => (
              <tr key={a.number}>
                <td className="py-0.5">
                  <Link to="/accounts" search={{ account: a.number }} className="hover:underline">{a.number} {a.name}</Link>
                </td>
                <td className="num py-0.5 text-right"><Amount cents={cents} lang={lang} /></td>
              </tr>
            ))}
            <tr className="border-t border-border font-semibold">
              <td className="py-0.5">{t("dashboard.liquidity")}</td>
              <td data-testid="dashboard-liquidity" className="num py-0.5 text-right"><Amount cents={total} lang={lang} /></td>
            </tr>
          </tbody>
        </table>
        <p className="mt-1 text-xs text-muted">{t("dashboard.asOf", { date: balanceTo })}</p>
      </Panel>

      <Panel>
        <h2 className="mb-2 font-medium">{t("dashboard.resultTitle", { year: year.label })}</h2>
        <div className="grid grid-cols-3 gap-3">
          <Figure testId="dashboard-revenue" label={t("dashboard.revenue")} cents={ytd.revenue} before={ytdBefore?.revenue} lang={lang} />
          <Figure testId="dashboard-expense" label={t("dashboard.expense")} cents={ytd.expense} before={ytdBefore?.expense} lang={lang} />
          <Figure testId="dashboard-result" label={t("dashboard.result")} cents={ytd.result} before={ytdBefore?.result} lang={lang} />
        </div>
        <h3 className="mt-4 mb-1 text-sm text-muted">{t("dashboard.thisMonth", { month: monthStart.slice(0, 7) })}</h3>
        <div className="grid grid-cols-3 gap-3">
          <Figure testId="dashboard-month-revenue" label={t("dashboard.revenue")} cents={month.revenue} before={monthBefore?.revenue} lang={lang} />
          <Figure testId="dashboard-month-expense" label={t("dashboard.expense")} cents={month.expense} before={monthBefore?.expense} lang={lang} />
          <Figure testId="dashboard-month-result" label={t("dashboard.result")} cents={month.result} before={monthBefore?.result} lang={lang} />
        </div>
      </Panel>

      <Panel className="md:col-span-2">
        <h2 className="mb-2 font-medium">{t("dashboard.monthsTitle", { year: year.label })}</h2>
        <MonthChart months={months} lang={lang} />
      </Panel>

      <Panel>
        <h2 className="mb-2 font-medium">{t("dashboard.drafts")}</h2>
        <p data-testid="dashboard-drafts" className="text-sm">
          {draftCount === 0 ? t("dashboard.noDrafts") : <Link to="/journal" className="text-accent hover:underline">{t("dashboard.draftsWaiting", { count: draftCount })}</Link>}
        </p>
        <div className="mt-3 flex gap-2">
          <Link to="/book" data-testid="dashboard-book" className="rounded-sm bg-accent px-3 py-1 text-sm text-on-accent hover:bg-accent-hover">{t("dashboard.newBooking")}</Link>
        </div>
      </Panel>

      <Panel>
        <h2 className="mb-2 font-medium">{t("dashboard.latest")}</h2>
        {latest.length === 0 ? (
          <p className="text-sm text-muted">{t("dashboard.noBookings")}</p>
        ) : (
          <table data-testid="dashboard-latest" className="w-full text-sm">
            <tbody>
              {latest.map((e) => (
                <tr key={e.id}>
                  <td className="num whitespace-nowrap py-0.5 pr-3 text-muted">{e.date}</td>
                  <td className="w-full py-0.5 pr-2">{e.text}</td>
                  <td className="num py-0.5 text-right">{formatCents(e.lines.filter((l) => l.side === "debit").reduce((s, l) => s + BigInt(l.amount), 0n), lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

/** Screens that the next M2 steps fill in. */
export function ComingSoon({ title }: { title: string }) {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={title} />
      <Notice>{t("common.comingSoon")}</Notice>
    </>
  );
}
