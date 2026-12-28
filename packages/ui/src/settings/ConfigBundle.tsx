import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { bundleApi, type BundleResultDto } from "../api/client";
import { ChangeTable, ErrorNotice, SaveActions } from "../components/SaveFlow";
import { Button, Notice } from "../components/ui";
import { INPUT } from "../bank/shared";
import { issueText } from "../issues";

// The whole configuration of a company as one zip file (PLAN A9, 3.7).

export function BundleExport({ companyId }: { companyId: string }) {
  const { t } = useTranslation();
  const run = useMutation({
    mutationFn: () => bundleApi.download(companyId),
    onSuccess: ({ name, blob }) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
    },
  });
  return (
    <>
      <Button data-testid="bundle-export" onClick={() => run.mutate()} disabled={run.isPending}>{t("bundle.export")}</Button>
      <ErrorNotice error={run.error} />
    </>
  );
}

/**
 * Choose a file → preview → save. With `companyId` the company is brought to the configuration of the
 * file, without it a new company is made from it.
 */
export function BundleImport({ companyId, onDone }: { companyId?: string; onDone: (companyId: string) => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [name, setName] = useState("");
  const [result, setResult] = useState<BundleResultDto>();
  const run = useMutation({
    mutationFn: (a: { file: File; name?: string; token?: string }) => bundleApi.load(a.file, { companyId, name: a.name, token: a.token }),
    onSuccess: async (r, a) => {
      setResult(r);
      if (!a.token) {
        if (a.name === undefined) setName(r.name);
        return;
      }
      if (!r.ok) return;
      clear();
      await qc.invalidateQueries();
      onDone(r.companyId!);
    },
  });
  const clear = () => {
    setFile(undefined);
    setResult(undefined);
    run.reset();
  };
  const wanted = companyId ? undefined : name.trim();
  const problem = (i: BundleResultDto["issues"][number]) => (i.path ? `${i.path}: ${issueText(t, i)}` : issueText(t, i));
  const nothing = !!companyId && !!result?.ok && result.changes.length === 0;

  return (
    <>
      <Button data-testid="bundle-import" onClick={() => input.current?.click()} disabled={run.isPending}>{t(companyId ? "bundle.import" : "bundle.create")}</Button>
      <input
        ref={input}
        type="file"
        accept=".zip,application/zip"
        data-testid="bundle-file"
        aria-label={t(companyId ? "bundle.import" : "bundle.create")}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          clear();
          setFile(f);
          run.mutate({ file: f });
        }}
      />
      {file && (
        <div data-testid="bundle-preview" className="mt-1 w-full rounded-sm border border-border-strong p-3 text-sm">
          <p className="font-medium">{t(companyId ? "bundle.previewUpdate" : "bundle.previewCreate", { name: file.name })}</p>
          <ErrorNotice error={run.error} />
          {result && result.contents.accounts > 0 && (
            <p data-testid="bundle-contents" className="mt-1 text-xs text-muted">{t("bundle.contents", { ...result.contents })}</p>
          )}
          {result && !companyId && result.contents.accounts > 0 && (
            <label className="mt-3 flex max-w-sm flex-col gap-1">
              <span className="text-xs text-muted">{t("bundle.name")}</span>
              <input data-testid="bundle-name" className={INPUT} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          {result && result.issues.length > 0 && (
            <div data-testid="bundle-issues" role="alert" className="mt-3 rounded-sm border border-danger bg-danger-soft px-3 py-2 text-danger">
              <p className="font-semibold">{t("bundle.issues")}</p>
              <ul className="list-disc pl-5">{result.issues.slice(0, 20).map((i, n) => <li key={n} className="break-words">{problem(i)}</li>)}</ul>
              {result.issues.length > 20 && <p>{t("bundle.more", { count: result.issues.length - 20 })}</p>}
            </div>
          )}
          {result && result.changes.length > 0 && <div className="overflow-x-auto"><ChangeTable testId="bundle-changes" changes={result.changes} /></div>}
          {nothing && <div className="mt-3"><Notice>{t("companySettings.noChanges")}</Notice></div>}
          {result?.ok && result.notes.length > 0 && (
            <ul data-testid="bundle-notes" className="mt-3 list-disc pl-5 text-muted">{result.notes.map((i, n) => <li key={n} className="break-words">{issueText(t, i)}</li>)}</ul>
          )}
          <SaveActions
            prefix="bundle"
            ready={!!result?.ok && !nothing && (!!companyId || !!wanted)}
            busy={run.isPending}
            onCheck={() => run.mutate({ file, ...(wanted ? { name: wanted } : {}) })}
            onSave={() => run.mutate({ file, token: result!.token, ...(wanted ? { name: wanted } : {}) })}
            saveLabel={t(companyId ? "bundle.apply" : "bundle.createNow")}
            onCancel={clear}
          />
        </div>
      )}
    </>
  );
}
