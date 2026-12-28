import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { BUILTIN_MODULES, COMPANY_SETTINGS, parseCompanyConfig, type ConfigIssue, type SettingField } from "@payday/core";
import { ApiError, setupApi, type Catalog, type ConfigIssueDto } from "../api/client";
import { useCompany } from "../company";
import { Button, Notice, PageHeader, Panel } from "../components/ui";
import { SchemaFields, type CatalogOptions } from "../settings/SchemaFields";
import { initialValues, issuesUnder, setPath, toRaw, type FormValues } from "../settings/schemaForm";

// Setup wizard (A1): a new company from the settings schema, checked with the same
// parseCompanyConfig as the server and the file import, then created on the server
// (which also installs the chosen chart and tax code file).

type Section = SettingField["section"];
const STEPS: { id: string; sections: Section[] }[] = [
  { id: "company", sections: ["company", "display"] },
  { id: "books", sections: ["books"] },
  { id: "fiscal_year", sections: ["fiscal_year"] },
  { id: "vat", sections: ["vat"] },
  { id: "review", sections: [] },
];

export const WIZARD_FIELDS = COMPANY_SETTINGS.filter((f) => f.type.kind !== "list" && f.type.kind !== "map" && f.section !== "appearance");

export function validate(raw: Record<string, unknown>, catalog: Catalog): ConfigIssue[] {
  const r = parseCompanyConfig(raw, {
    legalForms: new Set(catalog.legalForms.map((c) => c.id)),
    sizeClasses: new Set(catalog.sizeClasses.map((c) => c.id)),
    charts: new Set(catalog.charts.map((c) => c.id)),
    taxSets: new Set(catalog.taxSets.map((c) => c.id)),
    modules: BUILTIN_MODULES,
  });
  return r.ok ? [] : r.issues;
}

/** Choices for the catalog fields (legal forms, charts, tax code files, size classes). */
export function catalogOptions(catalog: Catalog, t: TFunction): CatalogOptions {
  const items = (list: { id: string; name: string }[], prefix?: string) =>
    list.map((c) => ({ value: c.id, label: prefix ? t(`${prefix}.${c.id}`, { defaultValue: c.name }) : c.name }));
  return {
    legalForms: items(catalog.legalForms),
    charts: items(catalog.charts),
    taxSets: items(catalog.taxSets),
    sizeClasses: items(catalog.sizeClasses, "enum"),
    sizeClassesOrAuto: [{ value: "auto", label: t("enum.auto") }, ...items(catalog.sizeClasses, "enum")],
  };
}

export function SetupPage() {
  const { t } = useTranslation();
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: setupApi.catalog });
  return (
    <>
      <PageHeader title={t("setup.title")} subtitle={t("setup.subtitle")} />
      {catalog.isError && <Notice tone="error">{String((catalog.error as Error).message)}</Notice>}
      {catalog.data && <Wizard catalog={catalog.data} />}
    </>
  );
}

function Wizard({ catalog }: { catalog: Catalog }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { select } = useCompany();
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<FormValues>(() => ({ ...initialValues(WIZARD_FIELDS), locale: i18n.language === "en" ? "en" : "de-DE" }));
  const [shownIssues, setShownIssues] = useState<ConfigIssue[]>([]);

  const options = useMemo(() => catalogOptions(catalog, t), [catalog, t]);

  const raw = toRaw(WIZARD_FIELDS, values);
  const current = STEPS[step]!;
  const fields = WIZARD_FIELDS.filter((f) => current.sections.includes(f.section));
  const stepKeys = (s: (typeof STEPS)[number]) => WIZARD_FIELDS.filter((f) => s.sections.includes(f.section)).map((f) => f.key);

  const create = useMutation({
    mutationFn: () => setupApi.createCompany(raw),
    onSuccess: async (c) => {
      await qc.invalidateQueries({ queryKey: ["companies"] });
      select(c.id);
      await navigate({ to: "/" });
    },
    onError: (e) => {
      const issues = e instanceof ApiError ? (e.body as { configIssues?: ConfigIssueDto[] } | null)?.configIssues : undefined;
      if (issues) setShownIssues(issues);
    },
  });

  const onChange = (path: string, v: FormValues[string]) => setValues((old) => setPath(old, path, v));

  function next() {
    const issues = issuesUnder(validate(raw, catalog), stepKeys(current));
    setShownIssues(issues);
    if (issues.length > 0) return;
    // VAT usually starts with the first fiscal year: suggest that date.
    if (STEPS[step + 1]?.id === "vat") {
      const vat = values.vat as FormValues;
      if (!vat.valid_from) {
        const fy = values.fiscal_year as FormValues;
        const first = fy.first_year as FormValues | undefined;
        const start = typeof first?.start === "string" && first.start ? first.start : `${new Date().getFullYear()}-${String(fy.start || "01-01")}`;
        onChange("vat.valid_from", start);
      }
    }
    setStep(step + 1);
  }

  const allIssues = current.id === "review" ? validate(raw, catalog) : [];

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <ol className="flex flex-wrap gap-1 text-sm" aria-label={t("setup.steps")}>
        {STEPS.map((s, i) => (
          <li
            key={s.id}
            aria-current={i === step ? "step" : undefined}
            className={`rounded-sm border px-2 py-1 ${i === step ? "border-accent bg-accent-soft font-semibold" : i < step ? "border-border text-text" : "border-border text-muted"}`}
          >
            {i + 1}. {t(`setup.step.${s.id}`)}
          </li>
        ))}
      </ol>

      <Panel title={t(`setup.step.${current.id}`)}>
        {current.id !== "review" ? (
          // a step showing one group (Umsatzsteuer) needs no second heading inside the panel
          <SchemaFields fields={fields} values={values} onChange={onChange} issues={shownIssues} options={options} flat={fields.length === 1} />
        ) : (
          <Review raw={raw} options={options} />
        )}
        {current.id === "review" && allIssues.length > 0 && (
          <div className="mt-3"><Notice tone="error">{allIssues.map((i) => `${i.path}: ${i.message}`).join(" · ")}</Notice></div>
        )}
        {create.isError && !(create.error instanceof ApiError && (create.error.body as { configIssues?: unknown })?.configIssues) && (
          <div className="mt-3"><Notice tone="error">{(create.error as Error).message}</Notice></div>
        )}
        {current.id === "review" && shownIssues.length > 0 && (
          <div className="mt-3"><Notice tone="error">{shownIssues.map((i) => `${i.path}: ${i.message}`).join(" · ")}</Notice></div>
        )}
      </Panel>

      <div className="flex justify-between gap-2">
        <Button onClick={() => { setShownIssues([]); setStep(step - 1); }} disabled={step === 0}>
          {t("setup.back")}
        </Button>
        {current.id === "review" ? (
          <Button variant="primary" data-testid="setup-create" disabled={allIssues.length > 0 || create.isPending} onClick={() => create.mutate()}>
            {t("setup.create")}
          </Button>
        ) : (
          <Button variant="primary" data-testid="setup-next" onClick={next}>
            {t("setup.next")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** A readable summary of what will be created. */
function Review({ raw, options }: { raw: Record<string, unknown>; options: CatalogOptions }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "de";
  const rows: [string, string][] = [];
  const walk = (fields: readonly SettingField[], obj: Record<string, unknown>, prefix: string) => {
    for (const f of fields) {
      const v = obj[f.key];
      if (v === undefined) continue;
      const label = prefix ? `${prefix} › ${f.label[lang]}` : f.label[lang];
      if (f.type.kind === "group") walk(f.type.fields, v as Record<string, unknown>, label);
      else if (typeof v === "boolean") rows.push([label, v ? t("common.yes") : t("common.no")]);
      else if (f.type.kind === "ref") rows.push([label, options[f.type.catalog]?.find((o) => o.value === v)?.label ?? String(v)]);
      else if (f.type.kind === "enum") rows.push([label, t(`enum.${String(v)}`, { defaultValue: String(v) })]);
      else rows.push([label, String(v)]);
    }
  };
  walk(WIZARD_FIELDS, raw, "");
  return (
    <dl data-testid="setup-review" className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="m-0">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
