import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PARTY_ROLES, partiesApi, type PartyDto, type PartyInput, type PartySaveDto } from "../api/client";
import { useCompany } from "../company";
import { Link } from "@tanstack/react-router";
import { ledgerApi } from "../api/client";
import { useYearRange } from "../fiscal-year";
import { SignedAmount } from "../components/Amount";
import { Button, Notice, PageHeader, Panel } from "../components/ui";
import { emptyPartner, filterPartners, toInput, toggleRole, type PartnerFilter } from "../partners/partnerForm";

// Geschäftspartner (C18): one contact list; customers are Debitoren, suppliers Kreditoren, each
// with a Personenkonto number. Master data can change any time (bookings show the new name).

const INPUT = "rounded-sm border border-border-strong bg-surface px-2 py-1 text-sm text-text";

export function PartnersPage() {
  const { t } = useTranslation();
  const { current } = useCompany();
  return (
    <>
      <PageHeader title={t("partners.title")} subtitle={t("partners.subtitle")} />
      {current ? <Partners key={current.id} companyId={current.id} /> : <Notice>{t("chart.noCompany")}</Notice>}
    </>
  );
}

export function PartnerBadges({ p }: { p: Pick<PartyDto, "debitorNo" | "kreditorNo"> }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex gap-1">
      {p.debitorNo && <span className="rounded-full bg-accent-soft px-1.5 text-xs">{t("partners.badge.debitor")} {p.debitorNo}</span>}
      {p.kreditorNo && <span className="rounded-full bg-subtle px-1.5 text-xs">{t("partners.badge.kreditor")} {p.kreditorNo}</span>}
    </span>
  );
}

function Partners({ companyId }: { companyId: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith("en") ? "en" : "de";
  const qc = useQueryClient();
  const api = partiesApi(companyId);
  const list = useQuery({ queryKey: ["parties", companyId], queryFn: api.list });
  // Saldo per Personenkonto for the chosen fiscal year (C18)
  const range = useYearRange({});
  const balances = useQuery({
    queryKey: ["personal-balances", companyId, range?.from, range?.to],
    queryFn: () => ledgerApi(companyId).personalBalances(range!.from, range!.to),
    enabled: !!range,
  });
  const saldo = (no: string | null | undefined) => {
    const r = no ? balances.data?.rows.find((x) => x.number === no) : undefined;
    return r ? BigInt(r.closing) : null;
  };
  const personalCell = (no: string | null | undefined) =>
    no ? (
      <span className="flex items-center gap-2">
        <Link to="/accounts" search={{ account: no }} data-testid={`personal-link-${no}`} className="text-accent underline-offset-2 hover:underline">{no}</Link>
        {saldo(no) !== null && <span data-testid={`personal-saldo-${no}`}><SignedAmount cents={saldo(no)!} lang={lang} /></span>}
      </span>
    ) : "";
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<PartnerFilter>("all");
  const [onlyActive, setOnlyActive] = useState(true);
  const [editing, setEditing] = useState<{ id?: string; input: PartyInput; uses: number }>();
  const [message, setMessage] = useState<string>();
  const [confirm, setConfirm] = useState<string>();
  const remove = useMutation({
    mutationFn: (p: PartyDto) => api.remove(p.id).then(() => p),
    onSuccess: async (p) => {
      setConfirm(undefined);
      setMessage(t("partners.deleted", { name: p.name }));
      await qc.invalidateQueries({ queryKey: ["parties", companyId] });
    },
  });

  if (list.isError) return <Notice tone="error">{(list.error as Error).message}</Notice>;
  if (!list.data) return null;
  const rows = filterPartners(list.data, q, filter, onlyActive);
  return (
    <div className="flex max-w-5xl flex-col gap-4">
      {message && <div data-testid="partners-message"><Notice>{message}</Notice></div>}
      {remove.isError && <Notice tone="error">{(remove.error as Error).message}</Notice>}
      {editing && (
        <PartnerForm
          key={editing.id ?? "new"}
          companyId={companyId}
          {...editing}
          onDone={(name) => {
            setEditing(undefined);
            setMessage(t("partners.saved", { name }));
          }}
          onCancel={() => setEditing(undefined)}
        />
      )}
      <Panel
        title={t("partners.count", { count: rows.length })}
        actions={
          <Button
            variant="primary"
            data-testid="partner-add"
            onClick={() => {
              setMessage(undefined);
              setEditing({ input: emptyPartner(), uses: 0 });
            }}
          >
            {t("partners.add")}
          </Button>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <input data-testid="partner-search" aria-label={t("partners.search")} placeholder={t("partners.search")} value={q} onChange={(e) => setQ(e.target.value)} className={`${INPUT} w-72`} />
          <div role="radiogroup" className="flex gap-1">
            {(["all", "debitor", "kreditor", "other"] as const).map((f) => (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={filter === f}
                data-testid={`partner-filter-${f}`}
                onClick={() => setFilter(f)}
                className={`rounded-full border px-3 py-0.5 text-sm ${filter === f ? "border-accent bg-accent-soft font-semibold" : "border-border hover:bg-subtle"}`}
              >
                {t(`partners.filter.${f}`)}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} />
            {t("partners.onlyActive")}
          </label>
        </div>
        {list.data.length === 0 ? (
          <p className="text-sm text-muted">{t("partners.empty")}</p>
        ) : (
          <table data-testid="partners-table" className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted">
                {(["name", "roles", "debitorNo", "kreditorNo", "iban", "uses"] as const).map((c) => (
                  <th key={c} className={`py-1 pr-3 font-normal ${c === "uses" ? "text-right" : ""}`}>{t(`partners.col.${c}`)}</th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} data-testid={`partner-row-${p.name}`} className={`border-b border-border ${p.active ? "" : "text-muted"}`}>
                  <td className="py-1 pr-3 font-medium">
                    {p.name}
                    {!p.active && <span className="ml-2 text-xs">({t("partners.inactive")})</span>}
                  </td>
                  <td className="py-1 pr-3 text-xs">{p.roles.map((r) => t(`partners.role.${r}`)).join(", ")}</td>
                  <td className="num py-1 pr-3">{personalCell(p.debitorNo)}</td>
                  <td className="num py-1 pr-3">{personalCell(p.kreditorNo)}</td>
                  <td className="num py-1 pr-3 text-xs">{p.iban ?? ""}</td>
                  <td className="num py-1 pr-3 text-right">{p.uses}</td>
                  <td className="py-1 text-right whitespace-nowrap">
                    <Button
                      variant="ghost"
                      data-testid={`partner-edit-${p.name}`}
                      onClick={() => {
                        setMessage(undefined);
                        setEditing({ id: p.id, input: toInput(p), uses: p.uses });
                      }}
                    >
                      {t("partners.edit")}
                    </Button>
                    {p.uses === 0 &&
                      (confirm === p.id ? (
                        <Button variant="ghost" data-testid={`partner-confirm-delete-${p.name}`} onClick={() => remove.mutate(p)}>
                          {t("partners.confirmDelete")}
                        </Button>
                      ) : (
                        <Button variant="ghost" data-testid={`partner-delete-${p.name}`} onClick={() => setConfirm(p.id)}>
                          {t("partners.delete")}
                        </Button>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
    </div>
  );
}

function PartnerForm(p: { companyId: string; id?: string; input: PartyInput; uses: number; onDone: (name: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const api = partiesApi(p.companyId);
  const [v, setV] = useState<PartyInput>(p.input);
  const [result, setResult] = useState<PartySaveDto>();
  const set = (patch: Partial<PartyInput>) => {
    setV((o) => ({ ...o, ...patch }));
    setResult(undefined);
  };
  const text = (k: "name" | "iban" | "vatId" | "email" | "address") => (
    <label className={`flex flex-col gap-1 text-sm text-muted ${k === "address" ? "sm:col-span-2" : ""}`}>
      {t(`partners.field.${k}`)}
      <input data-testid={`partner-${k}`} value={v[k] ?? ""} onChange={(e) => set({ [k]: e.target.value })} className={INPUT} />
    </label>
  );
  const done = async () => {
    await qc.invalidateQueries({ queryKey: ["parties", p.companyId] });
    p.onDone(v.name);
  };
  const run = useMutation({
    mutationFn: async (preview: boolean): Promise<PartySaveDto | "created"> => {
      if (!p.id) {
        const r = await api.create(v);
        return "id" in r ? "created" : r;
      }
      return api.update(p.id, v, preview);
    },
    onSuccess: async (r, preview) => {
      if (r === "created") return done();
      setResult(r);
      if (!preview && r.ok) await done();
    },
  });
  const locked = p.uses > 0;
  const ready = !!p.id && result?.ok && result.changes.length > 0;
  return (
    <Panel title={p.id ? t("partners.editTitle", { name: p.input.name }) : t("partners.newTitle")}>
      <div data-testid="partner-form" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {text("name")}
        {text("iban")}
        {text("vatId")}
        {text("email")}
        {text("address")}
        <fieldset className="flex flex-col gap-1 sm:col-span-3">
          <legend className="text-sm text-muted">{t("partners.field.roles")}</legend>
          <div className="flex flex-wrap gap-3">
            {PARTY_ROLES.map((r) => (
              <label key={r} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" data-testid={`partner-role-${r}`} checked={v.roles.includes(r)} onChange={(e) => set({ roles: toggleRole(v.roles, r, e.target.checked) })} />
                {t(`partners.role.${r}`)}
              </label>
            ))}
          </div>
        </fieldset>
        {(["debitorNo", "kreditorNo"] as const).map((k) => (
          <div key={k} className="flex flex-col gap-1 text-sm text-muted">
            {t(`partners.field.${k}`)}
            <span data-testid={`partner-${k}`} className="num min-h-9 content-center text-text">
              {p.input[k] ?? <span className="text-muted">{t("partners.autoNumber")}</span>}
            </span>
          </div>
        ))}
        <label className="flex items-center gap-2 self-end text-sm">
          <input type="checkbox" data-testid="partner-active" checked={v.active} onChange={(e) => set({ active: e.target.checked })} />
          {t("partners.field.active")}
        </label>
      </div>
      <p className="mt-2 text-xs text-muted">{locked ? t("partners.inUse", { count: p.uses }) + " " : ""}{t("partners.numbersHint")}</p>
      {result && result.issues.length > 0 && <div className="mt-2"><Notice tone="error">{result.issues.join(" · ")}</Notice></div>}
      {result?.ok && result.changes.length === 0 && <div className="mt-2"><Notice>{t("partners.noChanges")}</Notice></div>}
      {ready && (
        <table data-testid="partner-changes" className="mt-3 w-full text-sm">
          <tbody>
            {result.changes.map((c) => (
              <tr key={c.path} className="border-t border-border">
                <td className="py-1 pr-3 font-mono text-xs">{c.path}</td>
                <td className="py-1 pr-3 text-muted line-through">{c.before === undefined ? "" : String(c.before)}</td>
                <td className="py-1">{c.after === undefined ? "" : String(c.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {run.isError && <div className="mt-2"><Notice tone="error">{(run.error as Error).message}</Notice></div>}
      <div className="mt-3 flex gap-2">
        {p.id ? (
          <>
            <Button data-testid="partner-check" onClick={() => run.mutate(true)} disabled={run.isPending}>{t("partners.check")}</Button>
            {ready && <Button variant="primary" data-testid="partner-save" onClick={() => run.mutate(false)} disabled={run.isPending}>{t("partners.save")}</Button>}
          </>
        ) : (
          <Button variant="primary" data-testid="partner-create" onClick={() => run.mutate(false)} disabled={run.isPending}>{t("partners.create")}</Button>
        )}
        <Button variant="ghost" onClick={p.onCancel}>{t("partners.cancel")}</Button>
      </div>
    </Panel>
  );
}
