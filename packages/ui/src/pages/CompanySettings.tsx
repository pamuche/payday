import { DateInput } from "../components/DateInput";
import { issueText } from "../issues";
import { ChangeTable, ErrorNotice } from "../components/SaveFlow";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { COMPANY_SETTINGS, type SettingField } from "@payday/core";
import { setupApi, settingsApi, type Catalog, type ConfigUpdateDto, type RawConfigDto } from "../api/client";
import { useCompany } from "../company";
import { Button, Notice, Panel } from "../components/ui";
import { useTabs } from "../tabs/context";
import { BundleExport, BundleImport } from "../settings/ConfigBundle";
import { SchemaFields, type CatalogOptions } from "../settings/SchemaFields";
import { fromRaw, setPath, toRaw, type FormValues } from "../settings/schemaForm";
import { catalogOptions, WIZARD_FIELDS } from "./Setup";
import { bankRows, banksToRaw, missingDependencies, moduleRows, modulesToRaw, newBank, type BankRow, type ModuleRow } from "../settings/modulesBanks";

// Company settings (A11, PLAN 3.13): the same schema fields as the setup wizard, filled from the
// stored company.yaml. Locked settings are shown read-only with their reason; VAT is a history of
// settings, each "valid from" a date. Saving always previews the changes first; the server checks
// them again (parseCompanyConfig + checkConfigChange) and refuses stale versions.

// The sections are shown one at a time (settings/SettingsLayout.tsx) but are one form: a check or a
// save covers the changes of all of them.

type Section = SettingField["section"];
const FORMS: Record<"company" | "books", { id: string; sections: Section[] }[]> = {
  company: [{ id: "company", sections: ["company", "display"] }],
  books: [
    { id: "books", sections: ["books"] },
    { id: "fiscal_year", sections: ["fiscal_year"] },
  ],
};
const CONFIG_SECTIONS = ["company", "books", "vat", "banks", "modules", "transfer"] as const;
export type ConfigSection = (typeof CONFIG_SECTIONS)[number];
export const isConfigSection = (s: string): s is ConfigSection => (CONFIG_SECTIONS as readonly string[]).includes(s);
const VAT_FIELD = COMPANY_SETTINGS.find((f) => f.key === "vat")!;
const VAT_FIELDS = VAT_FIELD.type.kind === "group" ? VAT_FIELD.type.fields : [];
const MAIN_FIELDS = WIZARD_FIELDS.filter((f) => f.key !== "vat" && f.key !== "locale"); // the language is under "Darstellung"

/** The former address of these settings (bookmarks, stored tabs). */
export function OldCompanySettingsPage() {
  const { id } = useSearch({ strict: false }) as { id?: string };
  const { companies, current, loading } = useCompany();
  const { openIn } = useTabs();
  const navigate = useNavigate();
  const other = id !== current?.id && companies.some((c) => c.id === id) ? id : undefined;
  useEffect(() => {
    if (loading) return;
    void navigate({ to: "/settings", search: { section: "company" }, replace: true });
    if (other) openIn(other, "/settings?section=company");
  }, [loading]);
  return null;
}

/** The part of the configuration this form edits; the rest (Darstellung, Kategorien) may change meanwhile. */
function ownPart(config: Record<string, unknown>): string {
  const elsewhere = ["appearance", "locale", "categories"];
  return JSON.stringify(Object.entries(config).filter(([k]) => !elsewhere.includes(k)));
}

export function CompanySettings({ id, section, onDirty }: { id: string; section: ConfigSection | undefined; onDirty: (dirty: boolean) => void }) {
  const { t } = useTranslation();
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: setupApi.catalog });
  const raw = useQuery({ queryKey: ["config-raw", id], queryFn: () => settingsApi(id).raw() });
  // Kept here: a save reloads the stored settings, which starts a fresh editor.
  const [discarded, setDiscarded] = useState(0); // a new number starts the form afresh
  const [saved, setSaved] = useState<{ version: number; section: ConfigSection | undefined }>();
  return (
    <>
      {raw.isError && <Notice tone="error">{t("companySettings.notFound")}</Notice>}
      {catalog.isError && <Notice tone="error">{String((catalog.error as Error).message)}</Notice>}
      {saved && saved.section === section && (
        <div data-testid="settings-saved">
          <Notice>{t("companySettings.saved", { version: saved.version })}</Notice>
        </div>
      )}
      {catalog.data && raw.data && (
        <Editor
          key={`${discarded} ${ownPart(raw.data.config)}`}
          onDirty={onDirty}
          onDiscard={() => setDiscarded((n) => n + 1)}
          id={id}
          section={section}
          catalog={catalog.data}
          stored={raw.data}
          onEdit={() => setSaved(undefined)}
          onSaved={(version) => setSaved({ version, section })}
        />
      )}
    </>
  );
}

function vatList(v: unknown): Record<string, unknown>[] {
  if (Array.isArray(v)) return v as Record<string, unknown>[];
  return v && typeof v === "object" ? [v as Record<string, unknown>] : [];
}

function Editor({
  id,
  section,
  catalog,
  stored,
  onEdit,
  onSaved,
  onDirty,
  onDiscard,
}: {
  id: string;
  section: ConfigSection | undefined;
  catalog: Catalog;
  stored: RawConfigDto;
  onEdit: () => void;
  onSaved: (version: number) => void;
  onDirty: (dirty: boolean) => void;
  onDiscard: () => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const api = settingsApi(id);
  const options: CatalogOptions = useMemo(() => catalogOptions(catalog, t), [catalog, t]);
  const [values, setValues] = useState<FormValues>(() => fromRaw(MAIN_FIELDS, stored.config));
  const [vat, setVat] = useState<FormValues[]>(() => vatList(stored.config.vat).map((v) => fromRaw(VAT_FIELDS, v)));
  const [modules, setModules] = useState<ModuleRow[]>(() => moduleRows(stored.config.modules));
  const [banks, setBanks] = useState<BankRow[]>(() => bankRows(stored.config.banks));
  const [result, setResult] = useState<ConfigUpdateDto & { saved?: boolean }>();
  const [imported, setImported] = useState<{ name: string; yaml: string }>();
  const [file, setFile] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);
  const entered = JSON.stringify([values, vat, modules, banks]);
  const [untouched] = useState(entered);
  const dirty = entered !== untouched;
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);

  const locks = new Map(stored.locks.map((l) => [l.path, issueText(t, { message: l.reason, ...(l.code ? { code: l.code } : {}), ...(l.params ? { params: l.params } : {}) })]));
  const storedVatCount = vatList(stored.config.vat).length;
  const usedVat = (v: FormValues, i: number) =>
    i < storedVatCount && !!stored.postedUntil && typeof v.valid_from === "string" && v.valid_from <= stored.postedUntil;

  const config = (): Record<string, unknown> => {
    const list = vat.map((v) => toRaw(VAT_FIELDS, v));
    const out: Record<string, unknown> = {
      ...stored.config,
      ...toRaw(MAIN_FIELDS, values),
      vat: list.length === 1 ? list[0] : list,
      modules: modulesToRaw(modules),
    };
    if (banks.length > 0 || stored.config.banks !== undefined) out.banks = banksToRaw(banks);
    return out;
  };
  const run = useMutation({
    mutationFn: (a: { preview: boolean; yaml?: string }) =>
      api.save({ ...(a.yaml !== undefined ? { yaml: a.yaml } : { config: config() }), expectedVersion: stored.version, preview: a.preview }),
    onSuccess: async (r, a) => {
      setResult({ ...r, saved: !a.preview && r.ok && r.changes.length > 0 });
      if (!a.preview && r.ok && r.changes.length > 0) {
        setImported(undefined);
        onSaved(r.version);
        await qc.invalidateQueries({ queryKey: ["companies"] });
        await qc.invalidateQueries({ queryKey: ["config"] });
        await qc.invalidateQueries({ queryKey: ["config-raw", id] });
      }
    },
  });
  const edit = (fn: () => void) => {
    fn();
    setResult(undefined);
    onEdit();
  };

  const show = (v: unknown) => (v === undefined || v === "" ? t("companySettings.empty") : typeof v === "object" ? JSON.stringify(v) : String(v));
  const pending = result && result.ok && !result.saved && result.changes.length > 0;

  // The bar follows to every section while something is unsaved.
  const bar = dirty || !!imported || !!result?.issues.length || (section !== undefined && section !== "transfer");
  if (!section && !bar) return null;

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {(section === "company" || section === "books") && FORMS[section].map((sec) => {
        const fields = MAIN_FIELDS.filter((f) => sec.sections.includes(f.section));
        const open = fields.filter((f) => !locks.has(f.key));
        const closed = fields.filter((f) => locks.has(f.key));
        return (
          <Panel key={sec.id} title={t(`companySettings.section.${sec.id}`)}>
            <div data-testid={`section-${sec.id}`} className="flex flex-col gap-3">
              {open.length > 0 && (
                <SchemaFields fields={open} values={values} onChange={(p, v) => edit(() => setValues((o) => setPath(o, p, v)))} issues={result?.issues ?? []} options={options} />
              )}
              {closed.map((f) => (
                <fieldset key={f.key} disabled data-testid={`locked-${f.key}`} className="flex flex-col gap-2 opacity-80">
                  <SchemaFields fields={[f]} values={values} onChange={() => undefined} issues={[]} options={options} />
                  <p className="text-xs text-muted">{t("companySettings.locked", { reason: locks.get(f.key) })}</p>
                </fieldset>
              ))}
            </div>
          </Panel>
        );
      })}

      {section === "vat" && (
      <Panel title={t("companySettings.section.vat")}>
        <div className="flex flex-col gap-3">
          {vat.map((v, i) => {
            const used = usedVat(v, i);
            const title = typeof v.valid_from === "string" && v.valid_from ? t("companySettings.vatPeriod", { from: v.valid_from }) : t("companySettings.vatPeriodNew");
            return (
              <fieldset key={i} disabled={used} data-testid={`vat-period-${i}`} className="flex flex-col gap-2 rounded-sm border border-border p-3">
                <legend className="px-1 text-sm font-semibold">{title}</legend>
                {used && <p className="text-xs text-muted">{t("companySettings.vatUsed", { until: stored.postedUntil })}</p>}
                <SchemaFields
                  fields={VAT_FIELDS}
                  values={v}
                  prefix={vat.length === 1 ? "vat." : `vat[${i}].`}
                  onChange={(p, val) =>
                    edit(() => setVat((o) => o.map((x, j) => (j === i ? setPath(x, p.replace(/^vat(\[\d+\])?\./, ""), val) : x))))
                  }
                  issues={result?.issues ?? []}
                  options={options}
                />
                {!used && vat.length > 1 && (
                  <div>
                    <Button variant="ghost" onClick={() => edit(() => setVat((o) => o.filter((_, j) => j !== i)))}>
                      {t("companySettings.vatRemove")}
                    </Button>
                  </div>
                )}
              </fieldset>
            );
          })}
          <div>
            <Button
              data-testid="vat-add"
              onClick={() => edit(() => setVat((o) => [...o, { ...(o[o.length - 1] ?? fromRaw(VAT_FIELDS, {})), valid_from: "" }]))}
            >
              {t("companySettings.vatAdd")}
            </Button>
          </div>
        </div>
      </Panel>
      )}

      {section === "modules" && (
      <Panel title={t("companySettings.section.modules")}>
        <div data-testid="section-modules" className="flex flex-col gap-2">
          {modules.map((m, i) => (
            <div key={m.id} className="flex flex-wrap items-center gap-3">
              <label className="flex min-w-48 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  data-testid={`module-${m.id}`}
                  checked={m.enabled}
                  onChange={(e) => edit(() => setModules((o) => o.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x))))}
                />
                {t(`companySettings.module.${m.id}`, { defaultValue: m.name })}
              </label>
              <label className="flex items-center gap-2 text-sm text-muted">
                {t("companySettings.moduleFrom")}
                <DateInput
                  data-testid={`module-${m.id}-from`}
                  value={m.validFrom}
                  disabled={!m.enabled}
                  onChange={(e) => edit(() => setModules((o) => o.map((x, j) => (j === i ? { ...x, validFrom: e.target.value } : x))))}
                  className="rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text"
                />
              </label>
              {m.requires.length > 0 && (
                <span className="text-xs text-muted">
                  {t("companySettings.moduleNeeds", { names: m.requires.map((d) => t(`companySettings.module.${d}`, { defaultValue: d })).join(", ") })}
                </span>
              )}
            </div>
          ))}
          {missingDependencies(modules).map((d) => (
            <p key={d.id} data-testid="module-missing" className="text-sm text-danger">
              {t("companySettings.moduleMissing", {
                name: t(`companySettings.module.${d.id}`, { defaultValue: d.id }),
                needs: t(`companySettings.module.${d.needs}`, { defaultValue: d.needs }),
              })}
            </p>
          ))}
        </div>
      </Panel>
      )}

      {section === "banks" && (
      <Panel title={t("companySettings.section.banks")}>
        <div data-testid="section-banks" className="flex flex-col gap-3">
          {banks.length === 0 && <p className="text-sm text-muted">{t("companySettings.noBanks")}</p>}
          {banks.map((b, i) => {
            const set = (k: string, v: string) => edit(() => setBanks((o) => o.map((x, j) => (j === i ? { ...x, [k]: v } : x))));
            const text = (k: string, label: string) => (
              <label className="flex flex-col gap-1 text-sm text-muted">
                {label}
                <input
                  data-testid={`bank-${i}-${k}`}
                  value={typeof b[k] === "string" ? (b[k] as string) : ""}
                  onChange={(e) => set(k, e.target.value)}
                  className="rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text"
                />
              </label>
            );
            return (
              <fieldset key={i} data-testid={`bank-${i}`} className="grid grid-cols-2 gap-2 rounded-sm border border-border p-3 sm:grid-cols-3">
                {text("id", t("companySettings.bank.id"))}
                {text("bank", t("companySettings.bank.bank"))}
                {text("iban", t("companySettings.bank.iban"))}
                {text("account", t("companySettings.bank.account"))}
                <label className="flex flex-col gap-1 text-sm text-muted">
                  {t("companySettings.bank.connector")}
                  <select
                    data-testid={`bank-${i}-connector`}
                    value={typeof b.connector === "string" ? b.connector : "file"}
                    onChange={(e) => set("connector", e.target.value)}
                    className="rounded-sm border border-border bg-surface px-2 py-1 text-sm text-text"
                  >
                    {["file", "fints", "aqbanking"].map((c) => (
                      <option key={c} value={c}>{t(`companySettings.bank.c_${c}`)}</option>
                    ))}
                  </select>
                </label>
                <div className="flex items-end">
                  <Button variant="ghost" onClick={() => edit(() => setBanks((o) => o.filter((_, j) => j !== i)))}>
                    {t("companySettings.bank.remove")}
                  </Button>
                </div>
              </fieldset>
            );
          })}
          <div>
            <Button data-testid="bank-add" onClick={() => edit(() => setBanks((o) => [...o, newBank(o)]))}>
              {t("companySettings.bank.add")}
            </Button>
          </div>
          <p className="text-xs text-muted">{t("companySettings.bankHint")}</p>
        </div>
      </Panel>
      )}

      {section === "transfer" && (
        <>
      <Panel title={t("bundle.title")}>
        <p className="mb-2 text-xs text-muted">{t("bundle.hint")}</p>
        <div className="flex flex-wrap gap-2">
          <BundleExport companyId={id} />
          <BundleImport companyId={id} onDone={() => onSaved(stored.version)} />
        </div>
      </Panel>

      <Panel title={t("companySettings.section.file")}>
        <p className="mb-2 text-xs text-muted">{t("companySettings.fileHint")}</p>
        <div className="flex flex-wrap gap-2">
          <Button data-testid="file-show" onClick={async () => setFile(file === undefined ? await api.file() : undefined)}>
            {file === undefined ? t("companySettings.showFile") : t("companySettings.hideFile")}
          </Button>
          <Button
            onClick={async () => {
              const text = await api.file();
              const a = document.createElement("a");
              a.href = URL.createObjectURL(new Blob([text], { type: "text/yaml" }));
              a.download = "company.yaml";
              a.click();
              URL.revokeObjectURL(a.href);
            }}
          >
            {t("companySettings.export")}
          </Button>
          <Button onClick={() => fileInput.current?.click()}>{t("companySettings.import")}</Button>
          <input
            ref={fileInput}
            type="file"
            accept=".yaml,.yml,text/yaml"
            data-testid="file-import"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              const yaml = await f.text();
              setImported({ name: f.name, yaml });
              run.mutate({ preview: true, yaml });
            }}
          />
        </div>
        {file !== undefined && <pre data-testid="file-text" className="mt-3 max-h-96 overflow-auto rounded-sm border border-border bg-subtle p-2 text-xs">{file}</pre>}
      </Panel>
        </>
      )}

      {result && (
        <div data-testid="settings-result" className="flex flex-col gap-2">
          {result.issues.length > 0 && (
            <Notice tone="error">
              {t("companySettings.issues")}: {result.issues.map((i) => issueText(t, i)).join(" · ")}
            </Notice>
          )}
          {result.ok && result.changes.length === 0 && <Notice>{t("companySettings.noChanges")}</Notice>}
          {result.changes.length > 0 && !result.saved && (
            <Panel title={imported ? t("companySettings.importPreview", { name: imported.name }) : t("companySettings.changes")}>
              <ChangeTable testId="settings-changes" changes={result.changes} format={show} />
            </Panel>
          )}
        </div>
      )}
      <ErrorNotice error={run.error} />

      {bar && (
      <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border bg-bg py-3">
        {!imported && (
          <Button data-testid="settings-check" onClick={() => run.mutate({ preview: true })} disabled={run.isPending || !dirty}>
            {t("companySettings.check")}
          </Button>
        )}
        {pending && (
          <Button
            variant="primary"
            data-testid="settings-save"
            disabled={run.isPending}
            onClick={() => run.mutate(imported ? { preview: false, yaml: imported.yaml } : { preview: false })}
          >
            {imported ? t("companySettings.importApply") : t("companySettings.save")}
          </Button>
        )}
        {(pending || imported || dirty) && (
          <Button variant="ghost" data-testid="settings-discard" onClick={onDiscard}>
            {t("companySettings.discard")}
          </Button>
        )}
        {dirty && !pending && <span data-testid="settings-dirty" className="text-sm text-muted">{t("companySettings.unsaved")}</span>}
      </div>
      )}
    </div>
  );
}
