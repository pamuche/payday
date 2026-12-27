import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { bankApi, type ConfigChangeDto, type CsvDelimiter, type CsvInspectionDto, type ImportConfigDto, type ImportConfigFile } from "../api/client";
import { formatCents } from "../booking/format";
import { ChangeTable, SaveActions } from "../components/SaveFlow";
import { Button, Notice, Panel } from "../components/ui";
import { AMOUNT_FIELDS, DATE_FORMATS, MAIN_FIELDS, MORE_FIELDS, applyInspection, emptyForm, missingFields, toConfig, toForm, type AmountMode, type ConfigForm } from "./importConfig";
import { toBase64 } from "./list";
import { INPUT, ProblemNotice, TxTable, useLang } from "./shared";

// Import configurations (D6): how a bank's CSV file is read. Set up with a sample file and a live
// preview, stored in the company, saved as a YAML file and loaded from one.

interface Sample {
  fileName: string;
  data: string;
}
export interface EditorStart {
  sample?: Sample;
  /** Content loaded from a file. */
  config?: ImportConfigFile;
  /** Set when a stored configuration is changed. */
  existing?: ImportConfigDto;
}

function download(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/yaml" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export function ConfigList({ companyId, configs, onOpen, onMessage }: { companyId: string; configs: ImportConfigDto[]; onOpen: (e: EditorStart) => void; onMessage: (m: string | undefined) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const api = bankApi(companyId);
  const [confirm, setConfirm] = useState<string>();
  const [round, setRound] = useState(0);
  const load = useMutation({
    mutationFn: async (f: File) => api.readConfigFile(await f.text()),
    onSuccess: (config) => {
      // the same id: the file replaces the stored configuration, after a look at the changes
      const existing = configs.find((c) => c.id === config.id);
      onOpen({ config, ...(existing ? { existing } : {}) });
    },
    onSettled: () => setRound((n) => n + 1),
  });
  const save = useMutation({ mutationFn: (c: ImportConfigDto) => api.configFile(c.id), onSuccess: (f) => download(f.fileName, f.yaml) });
  const remove = useMutation({
    mutationFn: (c: ImportConfigDto) => api.deleteConfig(c.id).then(() => c),
    onSuccess: (c) => onMessage(t("bank.config.deleted", { name: c.name })),
    onSettled: async () => {
      setConfirm(undefined);
      await qc.invalidateQueries({ queryKey: ["import-configs", companyId] });
    },
  });
  return (
    <Panel
      title={t("bank.config.title")}
      actions={
        <span className="flex flex-wrap justify-end gap-2">
          <label className="inline-flex min-h-9 cursor-pointer items-center rounded-sm border border-border-strong bg-surface px-3 text-sm focus-within:outline-2 hover:bg-subtle">
            {t("bank.config.load")}
            <input key={round} type="file" accept=".yaml,.yml" className="sr-only" data-testid="config-load" onChange={(e) => e.target.files?.[0] && load.mutate(e.target.files[0])} />
          </label>
          <Button data-testid="config-new" onClick={() => onOpen({})}>{t("bank.config.new")}</Button>
        </span>
      }
    >
      <p className="mb-3 text-xs text-muted">{t("bank.config.hint")}</p>
      <ProblemNotice error={load.error ?? save.error ?? remove.error} />
      {configs.length === 0 ? (
        <p className="text-sm text-muted">{t("bank.config.none")}</p>
      ) : (
        <ul data-testid="config-list" className="flex flex-col divide-y divide-border">
          {configs.map((c) => (
            <li key={c.id} data-testid={`config-${c.id}`} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <span className="min-w-48 flex-1 font-medium">
                {c.name}
                {c.bankAccount && <span className="ml-2 text-xs font-normal text-muted">{c.bankAccount}</span>}
              </span>
              <Button data-testid="config-download" onClick={() => save.mutate(c)}>{t("bank.config.download")}</Button>
              <Button variant="ghost" data-testid="config-edit" onClick={() => onOpen({ existing: c })}>{t("bank.config.edit")}</Button>
              {confirm === c.id ? (
                <Button variant="danger" data-testid="config-confirm-delete" onClick={() => remove.mutate(c)}>{t("bank.config.confirmDelete")}</Button>
              ) : (
                <Button variant="ghost" data-testid="config-delete" onClick={() => setConfirm(c.id)}>{t("bank.config.delete")}</Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm text-muted">
      {label}
      {children}
    </label>
  );
}

export function ConfigEditor({ companyId, banks, start, onSaved, onCancel }: {
  companyId: string;
  banks: { id: string; label: string }[];
  start: EditorStart;
  onSaved: (c: { id: string; name: string }, sample: Sample | undefined) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const lang = useLang();
  const qc = useQueryClient();
  const api = bankApi(companyId);
  const { existing } = start;
  const [unknownAccount] = useState(() => {
    const id = start.config?.bank_account;
    return typeof id === "string" && !banks.some((b) => b.id === id) ? id : undefined;
  });
  const [form, setForm] = useState<ConfigForm>(() => {
    const content = start.config ?? existing?.config;
    const f = content ? toForm(content) : emptyForm();
    return unknownAccount ? { ...f, bankAccount: "" } : f;
  });
  const [sample, setSample] = useState<Sample>();
  const [look, setLook] = useState<CsvInspectionDto>();
  const [changes, setChanges] = useState<ConfigChangeDto[]>();
  const set = (patch: Partial<ConfigForm>) => {
    setForm((o) => ({ ...o, ...patch }));
    setChanges(undefined);
  };
  const inspect = useMutation({
    mutationFn: (v: { sample: Sample; delimiter?: CsvDelimiter }) => api.inspect(v.sample.data, v.delimiter),
    onSuccess: (r, v) => {
      setSample(v.sample);
      setLook(r);
      setChanges(undefined);
      setForm((o) => applyInspection(o, r));
    },
  });
  useEffect(() => {
    if (start.sample) inspect.mutate({ sample: start.sample });
    // the file the editor was opened with
  }, []);

  const config = toConfig(form);
  const missing = missingFields(form);
  const reading = { ...config, id: "sample", name: "sample", bank_account: undefined };
  const trial = useQuery({
    queryKey: ["config-trial", companyId, sample?.fileName, sample?.data.length, JSON.stringify(reading)],
    queryFn: () => api.tryConfig(sample!.data, reading),
    enabled: !!sample && missing.length === 0,
    retry: false,
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: async (preview: boolean): Promise<{ changes: ConfigChangeDto[] } | "saved"> => {
      if (existing) {
        const r = await api.updateConfig(existing.id, config, existing.version, preview);
        return preview ? r : "saved";
      }
      await api.createConfig(config);
      return "saved";
    },
    onSuccess: async (r) => {
      if (r !== "saved") return setChanges(r.changes);
      await qc.invalidateQueries({ queryKey: ["import-configs", companyId] });
      onSaved({ id: existing?.id ?? String(config.id), name: form.name.trim() }, sample);
    },
  });

  const header = look?.rows[look.headerRow] ?? [];
  const example = look?.rows.slice(look.headerRow + 1).find((r) => r.length >= header.length) ?? [];
  const names = [...new Set(header.filter(Boolean))];
  const column = (f: string) => {
    const chosen = form.columns[f] ?? [];
    const value = chosen.find((c) => names.includes(c)) ?? chosen[0] ?? "";
    const options = value && !names.includes(value) ? [value, ...names] : names;
    return (
      <Field key={f} label={t(`bank.config.field.${f}`)}>
        <select data-testid={`config-col-${f}`} className={INPUT} value={value} onChange={(e) => set({ columns: { ...form.columns, [f]: e.target.value ? [e.target.value] : [] } })}>
          <option value="">{t("bank.config.noColumn")}</option>
          {options.map((n) => {
            const v = example[header.lastIndexOf(n)];
            return <option key={n} value={n}>{v ? `${n} (${v.slice(0, 30)})` : n}</option>;
          })}
        </select>
      </Field>
    );
  };
  const text = (k: "outgoing" | "pending" | "periodLabel" | "balanceLabel", hint?: string) => (
    <Field label={t(`bank.config.${k}`)}>
      <input data-testid={`config-${k}`} className={INPUT} value={form[k]} title={hint} placeholder={hint} onChange={(e) => set({ [k]: e.target.value })} />
    </Field>
  );
  const label = (f: string) => t(f === "outgoing" ? "bank.config.outgoing" : `bank.config.field.${f}`);
  const grid = "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3";
  const canSave = missing.length === 0 && form.name.trim() !== "" && !(sample && trial.isError);
  return (
    <Panel title={existing ? t("bank.config.editTitle", { name: existing.name }) : t("bank.config.newTitle")}>
      <div data-testid="config-editor" className="flex flex-col gap-4">
        {unknownAccount && <Notice>{t("bank.config.unknownAccount", { id: unknownAccount })}</Notice>}
        <div className={grid}>
          <Field label={t("bank.config.sample")}>
            <input
              type="file"
              accept=".csv,.txt"
              data-testid="config-sample"
              className={`${INPUT} py-1.5`}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) inspect.mutate({ sample: { fileName: f.name, data: toBase64(new Uint8Array(await f.arrayBuffer())) } });
              }}
            />
          </Field>
          <Field label={t("bank.config.name")}>
            <input data-testid="config-name" className={INPUT} value={form.name} onChange={(e) => set({ name: e.target.value })} />
          </Field>
          <Field label={t("bank.config.account")}>
            <select data-testid="config-account" className={INPUT} value={form.bankAccount} onChange={(e) => set({ bankAccount: e.target.value })}>
              <option value="">{t("bank.config.noAccount")}</option>
              {banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
            </select>
          </Field>
        </div>
        <p className="text-xs text-muted">{sample ? sample.fileName : t("bank.config.sampleHint")}</p>
        <ProblemNotice error={inspect.error} />
        <div className={grid}>
          <Field label={t("bank.config.delimiter")}>
            <select
              data-testid="config-delimiter"
              className={INPUT}
              value={form.delimiter}
              onChange={(e) => {
                const delimiter = e.target.value as CsvDelimiter;
                if (sample) inspect.mutate({ sample, delimiter });
                else set({ delimiter });
              }}
            >
              <option value=";">{t("bank.config.delimiters.semicolon")}</option>
              <option value=",">{t("bank.config.delimiters.comma")}</option>
              <option value={"\t"}>{t("bank.config.delimiters.tab")}</option>
            </select>
          </Field>
          <Field label={t("bank.config.dateFormat")}>
            <select data-testid="config-date" className={INPUT} value={form.dateFormat} onChange={(e) => set({ dateFormat: e.target.value })}>
              {DATE_FORMATS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </Field>
          <Field label={t("bank.config.amountFormat")}>
            <select data-testid="config-amount" className={INPUT} value={form.amountFormat} onChange={(e) => set({ amountFormat: e.target.value })}>
              <option value="de-DE">{t("bank.config.amountFormats.de")}</option>
              <option value="en">{t("bank.config.amountFormats.en")}</option>
            </select>
          </Field>
          {look && (
            <Field label={t("bank.config.headerRow")}>
              <select data-testid="config-header" className={INPUT} value={look.headerRow} onChange={(e) => setLook({ ...look, headerRow: Number(e.target.value) })}>
                {look.rows.slice(0, 20).map((r, i) => <option key={i} value={i}>{t("bank.config.row", { n: i + 1, text: r.join(" | ").slice(0, 60) })}</option>)}
              </select>
            </Field>
          )}
        </div>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 font-semibold">{t("bank.config.columns")}</legend>
          <div className={grid}>
            {MAIN_FIELDS.map(column)}
            <Field label={t("bank.config.amountMode")}>
              <select data-testid="config-mode" className={INPUT} value={form.amountMode} onChange={(e) => set({ amountMode: e.target.value as AmountMode })}>
                {(Object.keys(AMOUNT_FIELDS) as AmountMode[]).map((m) => <option key={m} value={m}>{t(`bank.config.modes.${m}`)}</option>)}
              </select>
            </Field>
            {AMOUNT_FIELDS[form.amountMode].map(column)}
            {form.amountMode === "marked" && text("outgoing", t("bank.config.outgoingHint"))}
          </div>
          <details>
            <summary className="cursor-pointer text-sm">{t("bank.config.more")}</summary>
            <div className={`${grid} mt-3`}>
              {MORE_FIELDS.map(column)}
              {text("pending")}
              {text("periodLabel")}
              {text("balanceLabel")}
            </div>
            {names.length > 0 && (
              <fieldset className="mt-3 text-sm">
                <legend className="text-muted">{t("bank.config.purposeMore")}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {names.map((n) => {
                    const more = form.columns.purpose_more ?? [];
                    return (
                      <label key={n} className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          data-testid={`config-more-${n}`}
                          checked={more.includes(n)}
                          onChange={(e) => set({ columns: { ...form.columns, purpose_more: names.filter((x) => (x === n ? e.target.checked : more.includes(x))) } })}
                        />
                        {n}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </details>
        </fieldset>
        {missing.length > 0 && <div data-testid="config-missing"><Notice>{t("bank.config.missing", { fields: missing.map(label).join(", ") })}</Notice></div>}
        <ProblemNotice error={trial.error} />
        {trial.data && missing.length === 0 && (
          <div data-testid="config-result" className="flex flex-col gap-2">
            <h3 className="font-semibold">{t("bank.config.result")}</h3>
            <p className="text-sm text-muted">
              {t("bank.config.resultCount", {
                n: trial.data.count,
                opening: trial.data.opening ? formatCents(trial.data.opening, lang) : "–",
                closing: trial.data.closing ? formatCents(trial.data.closing, lang) : "–",
              })}
            </p>
            <TxTable testId="config-result-table" rows={trial.data.transactions.map((tx, i) => ({ key: String(i), tx, status: "" }))} />
          </div>
        )}
        {changes && (changes.length > 0 ? <ChangeTable testId="config-changes" changes={changes} /> : <Notice>{t("bank.config.noChanges")}</Notice>)}
        <ProblemNotice error={save.error} />
        <SaveActions
          prefix="config"
          ready={!!changes?.length}
          busy={save.isPending || !canSave}
          onCheck={existing ? () => save.mutate(true) : undefined}
          onSave={() => save.mutate(false)}
          onCancel={onCancel}
          {...(sample && !existing ? { saveLabel: t("bank.config.saveAndImport") } : {})}
        />
      </div>
    </Panel>
  );
}
