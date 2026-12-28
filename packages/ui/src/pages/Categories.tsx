import { DateInput } from "../components/DateInput";
import { issueText } from "../issues";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { MAX_CATEGORIES } from "@payday/core";
import { ApiError, ledgerApi, type ConfigIssueDto } from "../api/client";
import { Button, Notice, Panel } from "../components/ui";
import { useCompany } from "../company";
import { rowsFrom, toRaw, type CategoryRow } from "../settings/categoryForm";

// Settings › Buchungskategorien (C14) of the company in use: up to 5 categories, each with
// a list of allowed values or free text, optionally active only for a period.

const INPUT = "min-h-9 w-full rounded-sm border border-border-strong bg-surface px-2 text-text";
let keySeq = 0;

export function CategoriesPanel() {
  const { t } = useTranslation();
  const { current } = useCompany();
  if (!current) return null;
  return (
    <Panel title={t("settings.section.categories")}>
      <CategoryEditor key={current.id} companyId={current.id} />
    </Panel>
  );
}

function CategoryEditor({ companyId }: { companyId: string }) {
  const { t } = useTranslation();
  const api = useMemo(() => ledgerApi(companyId), [companyId]);
  const qc = useQueryClient();
  const config = useQuery({ queryKey: ["config", companyId], queryFn: api.config });
  const [rows, setRows] = useState<CategoryRow[]>();
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (config.data && !rows) setRows(rowsFrom(config.data.categories ?? []));
  }, [config.data, rows]);

  const save = useMutation({
    mutationFn: () => api.setCategoryDefinitions(toRaw(rows ?? [])),
    onSuccess: async () => {
      setSaved(true);
      await qc.invalidateQueries({ queryKey: ["config", companyId] });
      await qc.invalidateQueries({ queryKey: ["config-raw", companyId] });
      setRows(undefined); // reload from the saved config (ids of new rows)
    },
  });
  const issues = save.error instanceof ApiError ? (save.error.body as { configIssues?: ConfigIssueDto[] } | null)?.configIssues : undefined;
  if (!rows) return <p className="text-sm text-muted">{t("status.loading")}</p>;

  const update = (key: string, patch: Partial<CategoryRow>) => {
    setSaved(false);
    setRows((rs) => rs!.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };
  const issuesOf = (i: number) => (issues ?? []).filter((x) => x.path === "categories" || x.path.startsWith(`categories[${i}]`));

  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-muted">{t("categories.help")}</p>
      {rows.length === 0 && <p className="text-muted">{t("categories.noneDefined")}</p>}
      {rows.map((r, i) => (
        <fieldset key={r.key} data-testid={`category-${i}`} className="grid gap-2 rounded-sm border border-border p-3 sm:grid-cols-[1fr_1fr_auto]">
          <legend className="sr-only">{r.name || t("categories.new")}</legend>
          <label className="flex flex-col gap-1 text-muted">
            {t("categories.name")}
            <input data-testid="category-name" className={INPUT} value={r.name} onChange={(e) => update(r.key, { name: e.target.value })} />
            {r.id && <span className="text-xs">{t("categories.id", { id: r.id })}</span>}
          </label>
          <label className="row-span-2 flex flex-col gap-1 text-muted">
            {t("categories.values")}
            <textarea data-testid="category-values" rows={4} className={`${INPUT} py-1`} value={r.values} onChange={(e) => update(r.key, { values: e.target.value })} />
            <span className="text-xs">{t("categories.valuesHelp")}</span>
          </label>
          <div className="row-span-2 flex items-start justify-end">
            <Button variant="ghost" data-testid="category-remove" onClick={() => (setSaved(false), setRows((rs) => rs!.filter((x) => x.key !== r.key)))}>
              {t("categories.remove")}
            </Button>
          </div>
          <div className="flex gap-2">
            <label className="flex flex-1 flex-col gap-1 text-muted">
              {t("categories.activeFrom")}
              <DateInput className={INPUT} value={r.activeFrom} onChange={(e) => update(r.key, { activeFrom: e.target.value })} />
            </label>
            <label className="flex flex-1 flex-col gap-1 text-muted">
              {t("categories.activeTo")}
              <DateInput className={INPUT} value={r.activeTo} onChange={(e) => update(r.key, { activeTo: e.target.value })} />
            </label>
          </div>
          {issuesOf(i).length > 0 && (
            <ul className="col-span-full list-disc pl-5 text-danger">
              {issuesOf(i).map((x, n) => (
                <li key={n}>{issueText(t, x)}</li>
              ))}
            </ul>
          )}
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          data-testid="category-add"
          disabled={rows.length >= MAX_CATEGORIES}
          onClick={() => setRows((rs) => [...rs!, { key: `new-${++keySeq}`, id: "", name: "", values: "", activeFrom: "", activeTo: "" }])}
        >
          {t("categories.add", { max: MAX_CATEGORIES })}
        </Button>
        <Button variant="primary" data-testid="category-save" disabled={save.isPending} onClick={() => save.mutate()}>
          {t("categories.save")}
        </Button>
        {saved && (
          <span role="status" data-testid="category-saved" className="text-success">
            {t("categories.saved")}
          </span>
        )}
      </div>
      {save.isError && !issues && <Notice tone="error">{(save.error as Error).message}</Notice>}
    </div>
  );
}
