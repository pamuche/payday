import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { bankApi, ledgerApi, type BankFileInput, type BankImportDto, type BankIssueDto, type ImportConfigDto, type ImportReportDto, type StoredBankTxDto } from "../api/client";
import { ConfigEditor, ConfigList, type EditorStart } from "../bank/ImportConfigs";
import { Inbox } from "../bank/Inbox";
import { RuleEditor, RuleList, type RuleStart } from "../bank/Rules";
import { filterTransactions, toBase64, type StatusFilter } from "../bank/list";
import { INPUT, ProblemNotice, TxTable, issueCodes, useLang } from "../bank/shared";
import { formatCents } from "../booking/format";
import { useCompany } from "../company";
import { EmptyState, SaveActions } from "../components/SaveFlow";
import { SearchField } from "../components/SearchField";
import { Button, Notice, PageHeader, Panel } from "../components/ui";
import { formatDateText } from "../dates";
import { issueText } from "../issues";

// Bank (D6, D7): import a statement file with a preview, decide possible duplicates, see the
// transactions and the import history. Rules propose the Gegenkonto; "Zu buchen" books (E1 to E6).

export function BankPage() {
  const { t } = useTranslation();
  const { current } = useCompany();
  return (
    <>
      <PageHeader title={t("bank.title")} subtitle={t("bank.subtitle")} />
      {current ? <Bank key={current.id} companyId={current.id} /> : <Notice>{t("chart.noCompany")}</Notice>}
    </>
  );
}

function Bank({ companyId }: { companyId: string }) {
  const { t } = useTranslation();
  const api = bankApi(companyId);
  const config = useQuery({ queryKey: ["config", companyId], queryFn: ledgerApi(companyId).config });
  const transactions = useQuery({ queryKey: ["bank-transactions", companyId], queryFn: api.transactions });
  const imports = useQuery({ queryKey: ["bank-imports", companyId], queryFn: api.imports });
  const configs = useQuery({ queryKey: ["import-configs", companyId], queryFn: api.configs });
  const rules = useQuery({ queryKey: ["bank-rules", companyId], queryFn: api.rules });
  const proposals = useQuery({ queryKey: ["bank-proposals", companyId], queryFn: api.proposals });
  const accounts = useQuery({ queryKey: ["accounts", companyId], queryFn: () => ledgerApi(companyId).accounts() });
  const taxCodes = useQuery({ queryKey: ["tax-codes", companyId], queryFn: ledgerApi(companyId).taxCodes });
  const [message, setMessage] = useState<string>();
  const [rule, setRule] = useState<RuleStart>();
  const [editor, setEditor] = useState<EditorStart>();
  // a sample file goes on to the import once its configuration is saved
  const [queued, setQueued] = useState<BankFileInput>();
  const error = config.error ?? transactions.error ?? imports.error ?? configs.error ?? rules.error ?? proposals.error ?? accounts.error ?? taxCodes.error;
  if (error) return <ProblemNotice error={error} />;
  if (!config.data || !transactions.data || !imports.data || !configs.data || !rules.data || !proposals.data || !accounts.data || !taxCodes.data) return <p className="text-sm text-muted">{t("status.loading")}</p>;
  const openRule = (s: RuleStart) => {
    setMessage(undefined);
    setRule(s);
  };
  const banks = config.data.banks.map((b) => ({ id: b.id, label: b.iban ? `${b.id} · ${b.iban}` : b.id }));
  return (
    <div className="flex flex-col gap-4">
      {message && <div data-testid="bank-message"><Notice>{message}</Notice></div>}
      {banks.length === 0 ? (
        <EmptyState
          testId="bank-none"
          action={<Link to="/company-settings" search={{ id: companyId }} className="text-accent underline-offset-2 hover:underline">{t("bank.toSettings")}</Link>}
        >
          {t("bank.noBanks")}
        </EmptyState>
      ) : (
        <ImportPanel companyId={companyId} banks={banks} configs={configs.data} queued={queued} onMessage={setMessage} onConfigure={(sample) => setEditor({ sample })} />
      )}
      {editor && (
        <ConfigEditor
          key={editor.existing?.id ?? (editor.config ? "file" : "new")}
          companyId={companyId}
          banks={banks}
          start={editor}
          onCancel={() => setEditor(undefined)}
          onSaved={(c, sample) => {
            setEditor(undefined);
            setMessage(t("bank.config.saved", { name: c.name }));
            if (sample && banks.length > 0) setQueued({ ...sample, configId: c.id });
          }}
        />
      )}
      {rule && (
        <RuleEditor
          key={rule.existing?.id ?? JSON.stringify(rule.form)}
          companyId={companyId}
          banks={banks}
          accounts={accounts.data}
          taxCodes={taxCodes.data}
          start={rule}
          onCancel={() => setRule(undefined)}
          onSaved={(name) => {
            setRule(undefined);
            setMessage(t("bank.rules.saved", { name }));
          }}
        />
      )}
      {transactions.data.length > 0 && (
        <Inbox companyId={companyId} transactions={transactions.data} proposals={proposals.data} accounts={accounts.data} taxCodes={taxCodes.data} onRule={(form) => openRule({ form })} onMessage={setMessage} />
      )}
      <RuleList companyId={companyId} rules={rules.data} accounts={accounts.data} onOpen={openRule} onMessage={setMessage} />
      <Transactions companyId={companyId} rows={transactions.data} banks={banks} />
      <History companyId={companyId} rows={imports.data} onMessage={setMessage} />
      <ConfigList
        companyId={companyId}
        configs={configs.data}
        onMessage={setMessage}
        onOpen={(e) => {
          setMessage(undefined);
          setEditor(e);
        }}
      />
    </div>
  );
}

const useRefresh = (companyId: string) => {
  const qc = useQueryClient();
  return () => Promise.all(["bank-transactions", "bank-imports", "bank-proposals", "bank-rules"].map((k) => qc.invalidateQueries({ queryKey: [k, companyId] })));
};

function ImportPanel({ companyId, banks, configs, queued, onMessage, onConfigure }: {
  companyId: string;
  banks: { id: string; label: string }[];
  configs: ImportConfigDto[];
  queued: BankFileInput | undefined;
  onMessage: (m: string | undefined) => void;
  onConfigure: (sample: { fileName: string; data: string }) => void;
}) {
  const { t } = useTranslation();
  const refresh = useRefresh(companyId);
  const api = bankApi(companyId);
  const [bankId, setBankId] = useState("");
  const [configId, setConfigId] = useState("");
  const [file, setFile] = useState<BankFileInput>();
  const [round, setRound] = useState(0); // a new file input after each import, so the same file can be chosen again
  const preview = useMutation({ mutationFn: (f: BankFileInput) => api.preview(f) });
  const close = () => {
    setFile(undefined);
    preview.reset();
    save.reset();
    setRound((n) => n + 1);
  };
  const save = useMutation({
    mutationFn: (f: BankFileInput) => api.import(f),
    onSuccess: async (r) => {
      onMessage(t("bank.done", { file: r.fileName, ...r.counts }));
      close();
      await refresh();
    },
  });
  const check = (f: BankFileInput) => {
    save.reset();
    setFile(f);
    preview.mutate(f);
  };
  useEffect(() => {
    if (!queued) return;
    setConfigId(queued.configId ?? "");
    check({ ...queued, ...(bankId ? { bankId } : {}) });
    // only when a new file is handed over
  }, [queued]);
  const input = (f: { fileName: string; data: string }, bank: string, config: string): BankFileInput => ({
    fileName: f.fileName, data: f.data, ...(bank ? { bankId: bank } : {}), ...(config ? { configId: config } : {}),
  });
  const codes = issueCodes(preview.error);
  return (
    <Panel title={t("bank.import")}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm text-muted">
          {t("bank.account")}
          <select
            data-testid="bank-account"
            className={INPUT}
            value={bankId}
            onChange={(e) => {
              setBankId(e.target.value);
              if (file) check(input(file, e.target.value, configId));
            }}
          >
            <option value="">{t("bank.auto")}</option>
            {banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </select>
        </label>
        {configs.length > 0 && (
          <label className="flex flex-col gap-1 text-sm text-muted">
            {t("bank.config.use")}
            <select
              data-testid="bank-config"
              className={INPUT}
              value={configs.some((c) => c.id === configId) ? configId : ""}
              onChange={(e) => {
                setConfigId(e.target.value);
                if (file) check(input(file, bankId, e.target.value));
              }}
            >
              <option value="">{t("bank.config.auto")}</option>
              {configs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <label className="flex min-w-0 flex-col gap-1 text-sm text-muted">
          {t("bank.file")}
          <input
            key={round}
            type="file"
            data-testid="bank-file"
            accept=".xml,.zip,.sta,.mt940,.940,.txt,.csv"
            className={`${INPUT} max-w-full py-1.5`}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              onMessage(undefined);
              if (f) check(input({ fileName: f.name, data: toBase64(new Uint8Array(await f.arrayBuffer())) }, bankId, configs.some((c) => c.id === configId) ? configId : ""));
            }}
          />
        </label>
      </div>
      <p className="mt-2 text-xs text-muted">{t("bank.hint")}</p>
      <ProblemNotice error={preview.error ?? save.error} />
      {file && (codes.includes("bank_file_unknown") || codes.includes("bank_config_mismatch")) && (
        <Button className="mt-2" variant="primary" data-testid="bank-configure" onClick={() => onConfigure({ fileName: file.fileName, data: file.data })}>
          {t("bank.config.configure")}
        </Button>
      )}
      {file && preview.data && <Preview r={preview.data} />}
      {file && preview.data && <SaveActions prefix="bank" ready busy={save.isPending} onSave={() => save.mutate(file)} onCancel={close} saveLabel={t("bank.run")} />}
    </Panel>
  );
}

function Preview({ r }: { r: ImportReportDto }) {
  const { t } = useTranslation();
  const lang = useLang();
  const facts: [string, ReactNode][] = [
    [t("bank.account"), r.bankId],
    [t("bank.period"), r.from && r.to ? `${formatDateText(r.from, lang)} – ${formatDateText(r.to, lang)}` : "–"],
    [t("bank.opening"), r.opening ? formatCents(r.opening, lang) : "–"],
    [t("bank.closing"), r.closing ? formatCents(r.closing, lang) : "–"],
    ...(["new", "duplicate", "uncertain", "pending"] as const).map((k): [string, ReactNode] => [t(`bank.count.${k}`), <span data-testid={`bank-count-${k}`}>{r.counts[k]}</span>]),
  ];
  return (
    <div data-testid="bank-preview" className="mt-4 flex flex-col gap-3 border-t border-border pt-3">
      <h3 className="font-semibold">{t("bank.preview", { file: r.fileName })}</h3>
      <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs text-muted">{k}</dt>
            <dd className="num text-left!">{v}</dd>
          </div>
        ))}
      </dl>
      <Warnings list={r.warnings} />
      <TxTable
        testId="bank-preview-table"
        rows={r.items.map((i, n) => ({
          key: String(n),
          tx: i.transaction,
          status: t(`bank.status.${i.status}`),
          muted: i.status === "duplicate",
          note: i.status === "uncertain" && i.matched ? t("bank.similarTo", { date: formatDateText(i.matched.bookingDate, lang), name: i.matched.name ?? i.matched.purpose }) : undefined,
        }))}
      />
    </div>
  );
}

function Warnings({ list }: { list: BankIssueDto[] }) {
  const { t } = useTranslation();
  if (list.length === 0) return null;
  return (
    <ul data-testid="bank-warnings" className="flex flex-col gap-1 rounded-sm border border-border-strong bg-subtle px-3 py-2 text-sm">
      {list.map((w, i) => <li key={i}>{issueText(t, w)}</li>)}
    </ul>
  );
}

function Transactions({ companyId, rows, banks }: { companyId: string; rows: StoredBankTxDto[]; banks: { id: string; label: string }[] }) {
  const { t } = useTranslation();
  const lang = useLang();
  const refresh = useRefresh(companyId);
  const [q, setQ] = useState("");
  const [bankId, setBankId] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const decide = useMutation({
    mutationFn: (d: { ids: string[]; decision: "new" | "duplicate" }) => bankApi(companyId).decide(d.ids, d.decision),
    onSettled: refresh,
  });
  const qc = useQueryClient();
  const unlink = useMutation({ mutationFn: (id: string) => bankApi(companyId).unlink(id), onSettled: () => qc.invalidateQueries() });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const uncertain = rows.filter((r) => r.status === "uncertain");
  const list = filterTransactions(rows, { q, bankId, status }, lang);
  const button = (r: StoredBankTxDto, decision: "new" | "duplicate") => (
    <Button data-testid={`bank-decide-${decision}`} disabled={decide.isPending} onClick={() => decide.mutate({ ids: [r.id], decision })}>
      {t(decision === "new" ? "bank.isNew" : "bank.isDuplicate")}
    </Button>
  );
  return (
    <Panel title={t("bank.transactions")} actions={<SearchField value={q} onChange={setQ} testId="bank-search" placeholder={t("bank.search")} />}>
      {uncertain.length > 0 && (
        <div data-testid="bank-uncertain" className="mb-3 flex flex-wrap items-center gap-3 rounded-sm border border-border-strong bg-subtle px-3 py-2 text-sm">
          <span className="min-w-0 flex-1 basis-64">{t("bank.uncertainHint", { n: uncertain.length })}</span>
          <Button data-testid="bank-all-duplicates" disabled={decide.isPending} onClick={() => decide.mutate({ ids: uncertain.map((r) => r.id), decision: "duplicate" })}>
            {t("bank.allDuplicates", { n: uncertain.length })}
          </Button>
        </div>
      )}
      <ProblemNotice error={decide.error ?? unlink.error} />
      {rows.length === 0 ? (
        <EmptyState testId="bank-empty">{t("bank.emptyTransactions")}</EmptyState>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <select data-testid="bank-filter-account" aria-label={t("bank.account")} className={INPUT} value={bankId} onChange={(e) => setBankId(e.target.value)}>
              <option value="">{t("bank.allAccounts")}</option>
              {banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
            </select>
            <div role="radiogroup" aria-label={t("bank.col.status")} className="flex gap-1">
              {(["all", "uncertain", "duplicate"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={status === s}
                  data-testid={`bank-filter-${s}`}
                  onClick={() => setStatus(s)}
                  className={`rounded-full border px-3 py-0.5 text-sm ${status === s ? "border-accent bg-accent-soft font-semibold" : "border-border hover:bg-subtle"}`}
                >
                  {t(`bank.filter.${s}`)}
                </button>
              ))}
            </div>
          </div>
          {list.length === 0 ? (
            <p className="text-sm text-muted">{t("bank.nothingFound")}</p>
          ) : (
            <TxTable
              testId="bank-table"
              rows={list.map((r) => {
                const original = r.duplicateOf ? byId.get(r.duplicateOf) : undefined;
                return {
                  key: r.id,
                  tx: r,
                  status: t(r.entryId ? "bank.status.booked" : `bank.status.${r.status}`),
                  muted: r.status === "duplicate",
                  note: r.status !== "imported" && original ? t("bank.similarTo", { date: formatDateText(original.bookingDate, lang), name: original.name ?? original.purpose }) : undefined,
                  actions: r.entryId ? (
                    <button type="button" data-testid="bank-unlink" title={t("bank.unlinkHint")} disabled={unlink.isPending} className="ml-2 min-h-6 text-xs text-muted underline-offset-2 hover:underline" onClick={() => unlink.mutate(r.id)}>{t("bank.unlink")}</button>
                  ) : r.status === "imported" ? undefined : <span className="flex flex-wrap gap-2 py-1">{r.status === "uncertain" && button(r, "duplicate")}{button(r, "new")}</span>,
                };
              })}
            />
          )}
        </>
      )}
    </Panel>
  );
}

function History({ companyId, rows, onMessage }: { companyId: string; rows: BankImportDto[]; onMessage: (m: string | undefined) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const refresh = useRefresh(companyId);
  const [confirm, setConfirm] = useState<string>();
  const undo = useMutation({
    mutationFn: (r: BankImportDto) => bankApi(companyId).undo(r.id).then((x) => ({ ...x, file: r.fileName })),
    onSuccess: (x) => onMessage(t("bank.undoneMessage", { file: x.file, n: x.removed })),
    onSettled: async () => {
      setConfirm(undefined);
      await refresh();
    },
  });
  return (
    <Panel title={t("bank.history")}>
      <ProblemNotice error={undo.error} />
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{t("bank.emptyHistory")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table data-testid="bank-history" className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted">
                {[t("bank.col.imported"), t("bank.account"), t("bank.col.file"), t("bank.period"), t("bank.col.counts"), ""].map((h, i) => <th key={i} className="py-1 pr-3 font-normal">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={`border-b border-border align-top ${r.status === "undone" ? "text-muted" : ""}`}>
                  <td className="num whitespace-nowrap py-1 pr-3 text-left!">{formatDateText(r.createdAt.slice(0, 10), lang)}</td>
                  <td className="py-1 pr-3">{r.bankId}</td>
                  <td className="py-1 pr-3">
                    {r.fileName}
                    {r.warnings.map((w, i) => <span key={i} className="block text-xs text-muted">{issueText(t, w)}</span>)}
                    {r.duplicates.length > 0 && (
                      <details className="text-xs text-muted">
                        <summary className="cursor-pointer">{t("bank.duplicates", { n: r.duplicates.length })}</summary>
                        <ul>
                          {r.duplicates.map((d, i) => <li key={i}>{formatDateText(d.bookingDate, lang)} · {formatCents(d.amount, lang)} · {d.name ?? d.purpose}</li>)}
                        </ul>
                      </details>
                    )}
                  </td>
                  <td className="num whitespace-nowrap py-1 pr-3 text-left!">{r.from && r.to ? `${formatDateText(r.from, lang)} – ${formatDateText(r.to, lang)}` : ""}</td>
                  <td className="num py-1 pr-3 text-left!">{r.counts.new} / {r.counts.duplicate} / {r.counts.uncertain}</td>
                  <td className="py-1 text-right">
                    {r.status === "undone" ? (
                      t("bank.undone")
                    ) : r.canUndo && (confirm === r.id ? (
                      <Button variant="danger" data-testid="bank-undo-confirm" disabled={undo.isPending} onClick={() => undo.mutate(r)}>{t("bank.undoConfirm", { n: r.counts.new + r.counts.uncertain })}</Button>
                    ) : (
                      <Button variant="ghost" data-testid="bank-undo" onClick={() => { onMessage(undefined); setConfirm(r.id); }}>{t("bank.undo")}</Button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
