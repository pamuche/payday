import { ColorPicker } from "../components/ColorPicker";
import { markStyle } from "../theme/marks";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { chartApi, ledgerApi, type AccountInput, type AccountSaveDto, type ChartAccountDto, type ChartTableDto } from "../api/client";
import { useCompany } from "../company";
import { useHasVat } from "../vat";
import { Button, Notice, PageHeader, Panel } from "../components/ui";

// Chart of accounts (B2, A11): the company's own copy. Add, rename, deactivate; an account in
// use can only be renamed, a role account stays active. The rules are core's checkAccount, applied
// by the server; this screen shows them before saving.

const TYPES = ["asset", "liability", "equity", "revenue", "expense", "closing"] as const;
const INPUT = "rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text";

export function ChartLinkPanel() {
  const { t } = useTranslation();
  const { current } = useCompany();
  const vat = useHasVat();
  return (
    <Panel title={vat ? t("chart.title") : t("chart.titleNoVat")}>
      <p className="mb-2 text-sm text-muted">{t("chart.linkHint")}</p>
      {current ? (
        <div className="flex gap-4">
          <Link to="/chart" data-testid="open-chart" className="text-sm text-accent hover:underline">
            {t("chart.open")}
          </Link>
          {vat && (
            <Link to="/tax-codes" data-testid="open-tax-codes" className="text-sm text-accent hover:underline">
              {t("taxCodes.open")}
            </Link>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted">{t("chart.noCompany")}</p>
      )}
    </Panel>
  );
}

export function ChartPage() {
  const { t } = useTranslation();
  const { current } = useCompany();
  return (
    <>
      <PageHeader title={t("chart.title")} subtitle={current?.name} />
      {current ? <ChartEditor key={current.id} companyId={current.id} /> : <Notice>{t("chart.noCompany")}</Notice>}
    </>
  );
}

function ChartEditor({ companyId }: { companyId: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const api = chartApi(companyId);
  const table = useQuery({ queryKey: ["chart", companyId], queryFn: api.table });
  const vat = useHasVat();
  const taxCodes = useQuery({ queryKey: ["tax-codes", companyId], queryFn: ledgerApi(companyId).taxCodes, enabled: vat });
  const [q, setQ] = useState("");
  const [onlyActive, setOnlyActive] = useState(false);
  const [editing, setEditing] = useState<{ input: AccountInput; create: boolean; stored?: ChartAccountDto }>();
  const [saved, setSaved] = useState<string>();

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (table.data?.accounts ?? []).filter(
      (a) => (!onlyActive || a.active) && (!s || a.number.startsWith(s) || a.name.toLowerCase().includes(s)),
    );
  }, [table.data, q, onlyActive]);
  const posLabel = (id: string | null) => {
    if (!id) return "";
    const p = table.data?.positions.find((x) => x.id === id);
    return p ? `${id} ${p.label[lang] ?? ""}` : id;
  };

  if (table.isError) return <Notice tone="error">{(table.error as Error).message}</Notice>;
  if (!table.data) return null;
  return (
    <div className="flex flex-col gap-4">
      {saved && (
        <div data-testid="chart-saved">
          <Notice>{t("chart.saved", { number: saved })}</Notice>
        </div>
      )}
      {editing && (
        <AccountForm
          key={`${editing.create}-${editing.input.number}`}
          companyId={companyId}
          table={table.data}
          taxCodes={(taxCodes.data ?? []).map((c) => c.id)}
          vat={vat}
          {...editing}
          onDone={(n) => {
            setEditing(undefined);
            setSaved(n);
          }}
          onCancel={() => setEditing(undefined)}
        />
      )}
      <Panel
        title={t("chart.count", { shown: rows.length, total: table.data.accounts.length })}
        actions={
          <div className="flex gap-2">
            <Button
              data-testid="chart-add"
              variant="primary"
              onClick={() => {
                setSaved(undefined);
                setEditing({ create: true, input: { number: "", name: "", type: "expense", taxCode: null, auto: false, reportPosition: null, active: true, color: null } });
              }}
            >
              {t("chart.add")}
            </Button>
            <Button
              onClick={async () => {
                const text = await api.file();
                const a = document.createElement("a");
                a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
                a.download = "accounts.csv";
                a.click();
                URL.revokeObjectURL(a.href);
              }}
            >
              {t("chart.export")}
            </Button>
          </div>
        }
      >
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <input data-testid="chart-search" aria-label={t("chart.search")} placeholder={t("chart.search")} value={q} onChange={(e) => setQ(e.target.value)} className={`${INPUT} w-64`} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} />
            {t("chart.onlyActive")}
          </label>
        </div>
        <table data-testid="chart-table" className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-muted">
              {(["number", "name", "type", "tax", "position", "roles", "status"] as const).filter((c) => vat || c !== "tax").map((c) => (
                <th key={c} className="py-1 pr-3 font-normal">{t(`chart.col.${c}`)}</th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.number} data-testid={`chart-row-${a.number}`} style={markStyle(a.color)} className={`border-b border-border ${a.active ? "" : "text-muted"}`}>
                <td className="py-1 pr-3 font-mono">{a.number}</td>
                <td className="py-1 pr-3">{a.name}</td>
                <td className="py-1 pr-3">{t(`chart.type.${a.type}`)}</td>
                {vat && <td className="py-1 pr-3">{a.taxCode ? `${a.taxCode}${a.auto ? ` (${t("chart.auto")})` : ""}` : ""}</td>}
                <td className="py-1 pr-3 text-xs">{posLabel(a.position)}</td>
                <td className="py-1 pr-3 font-mono text-xs">{a.roles.join(", ")}</td>
                <td className="py-1 pr-3 text-xs">
                  {[a.used ? t("chart.inUse") : "", a.active ? "" : t("chart.inactive")].filter(Boolean).join(", ")}
                </td>
                <td className="py-1 text-right">
                  <Button
                    variant="ghost"
                    data-testid={`chart-edit-${a.number}`}
                    onClick={() => {
                      setSaved(undefined);
                      setEditing({ create: false, stored: a, input: { number: a.number, name: a.name, type: a.type, taxCode: a.taxCode, auto: a.auto, reportPosition: a.reportPosition, active: a.active, color: a.color } });
                    }}
                  >
                    {t("chart.edit")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-muted">{t("chart.fileHint")}</p>
      </Panel>
    </div>
  );
}

/** Form values of an existing account. */
export const accountInputOf = (a: ChartAccountDto): AccountInput => ({
  number: a.number, name: a.name, type: a.type, taxCode: a.taxCode, auto: a.auto, reportPosition: a.reportPosition, active: a.active, color: a.color,
});

export function AccountForm(p: {
  companyId: string;
  table: ChartTableDto;
  taxCodes: string[];
  vat: boolean;
  input: AccountInput;
  create: boolean;
  stored?: ChartAccountDto;
  onDone: (number: string) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const qc = useQueryClient();
  const api = chartApi(p.companyId);
  const [a, setA] = useState<AccountInput>(p.input);
  const [result, setResult] = useState<AccountSaveDto>();
  const locked = !p.create && !!p.stored?.used;
  const rangePosition = p.stored && !p.stored.reportPosition ? p.stored.position : null;
  const set = (patch: Partial<AccountInput>) => {
    setA((o) => ({ ...o, ...patch }));
    setResult(undefined);
  };
  const run = useMutation({
    mutationFn: (preview: boolean) => (p.create ? api.add(a, preview) : api.update(a, preview)),
    onSuccess: async (r, preview) => {
      setResult(r);
      if (!preview && r.ok) {
        await qc.invalidateQueries({ queryKey: ["chart", p.companyId] });
        await qc.invalidateQueries({ queryKey: ["accounts", p.companyId] });
        p.onDone(a.number);
      }
    },
  });
  const issue = (path: string) => result?.issues.filter((i) => i.path === path).map((i) => i.message).join("; ");
  const field = (path: string, label: string, control: React.ReactNode) => (
    <label className="flex flex-col gap-1 text-sm text-muted">
      {label}
      {control}
      {issue(path) && <span className="text-xs text-danger">{issue(path)}</span>}
    </label>
  );
  const ready = result?.ok && result.changes.length > 0;

  return (
    <Panel title={p.create ? t("chart.newTitle") : t("chart.editTitle", { number: a.number })}>
      <div data-testid="account-form" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {field(
          "number",
          t("chart.col.number"),
          <input data-testid="acc-number" value={a.number} disabled={!p.create} maxLength={p.table.numberLength} inputMode="numeric" onChange={(e) => set({ number: e.target.value.trim() })} className={INPUT} />,
        )}
        {field("name", t("chart.col.name"), <input data-testid="acc-name" value={a.name} onChange={(e) => set({ name: e.target.value })} className={INPUT} />)}
        {field(
          "type",
          t("chart.col.type"),
          <select data-testid="acc-type" value={a.type} disabled={locked} onChange={(e) => set({ type: e.target.value })} className={INPUT}>
            {TYPES.map((x) => (
              <option key={x} value={x}>{t(`chart.type.${x}`)}</option>
            ))}
          </select>,
        )}
        {p.vat && field(
          "tax_code",
          t("chart.col.tax"),
          <select data-testid="acc-tax" value={a.taxCode ?? ""} disabled={locked} onChange={(e) => set({ taxCode: e.target.value || null, auto: e.target.value ? a.auto : false })} className={INPUT}>
            <option value="">{t("chart.noTax")}</option>
            {p.taxCodes.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>,
        )}
        {p.vat && <label className="flex items-center gap-2 self-end text-sm">
          <input type="checkbox" data-testid="acc-auto" checked={a.auto} disabled={locked || !a.taxCode} onChange={(e) => set({ auto: e.target.checked })} />
          {t("chart.auto")}
        </label>}
        {field(
          "report_position",
          t("chart.col.position"),
          <select data-testid="acc-position" value={a.reportPosition ?? ""} disabled={locked} onChange={(e) => set({ reportPosition: e.target.value || null })} className={INPUT}>
            <option value="">{rangePosition ? t("chart.rangePosition", { position: rangePosition }) : t("chart.noPosition")}</option>
            {p.table.positions.map((x) => (
              <option key={x.id} value={x.id}>{`${x.id} ${x.label[lang] ?? ""}`}</option>
            ))}
          </select>,
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="acc-active" checked={a.active} disabled={locked} onChange={(e) => set({ active: e.target.checked })} />
          {t("chart.active")}
        </label>
        <div className="flex flex-col gap-1 text-sm text-muted sm:col-span-3">
          {t("color.label")}
          <ColorPicker value={a.color} onChange={(color) => set({ color })} testId="acc-color" />
        </div>
        {issue("active") && <p className="text-xs text-danger sm:col-span-2">{issue("active")}</p>}
      </div>
      {locked && <p className="mt-2 text-xs text-muted">{t("chart.usedHint")}</p>}
      {!p.create && (p.stored?.roles.length ?? 0) > 0 && <p className="mt-1 text-xs text-muted">{t("chart.roleHint", { roles: p.stored!.roles.join(", ") })}</p>}
      {ready && (
        <table data-testid="account-changes" className="mt-3 w-full text-sm">
          <tbody>
            {result.changes.map((c) => (
              <tr key={c.path} className="border-t border-border">
                <td className="py-1 pr-3 font-mono text-xs">{c.path}</td>
                <td className="py-1 pr-3 text-muted line-through">{c.before === undefined ? "" : String(c.before)}</td>
                <td className="py-1">{String(c.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {run.isError && <div className="mt-2"><Notice tone="error">{(run.error as Error).message}</Notice></div>}
      <div className="mt-3 flex gap-2">
        <Button data-testid="acc-check" onClick={() => run.mutate(true)} disabled={run.isPending}>{t("chart.check")}</Button>
        {ready && (
          <Button variant="primary" data-testid="acc-save" onClick={() => run.mutate(false)} disabled={run.isPending}>{t("chart.save")}</Button>
        )}
        <Button variant="ghost" onClick={p.onCancel}>{t("chart.cancel")}</Button>
      </div>
    </Panel>
  );
}
