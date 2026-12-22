import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { companiesApi, type Company } from "../api/client";
import { useCompany } from "../company";
import { CompanyLogo } from "../components/CompanyLogo";
import { Button, Notice, Panel } from "../components/ui";

// Settings › Firmen (PLAN A3b, A3c): all companies, which one is in use (shown in the menu),
// logo, new company.

const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
const LOGO_MAX = 512 * 1024;

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export function CompaniesPanel() {
  const { t } = useTranslation();
  const { companies, current, select, loading } = useCompany();
  return (
    <div id="companies">
      <Panel
        title={t("companies.title")}
        actions={
          <Link to="/setup" data-testid="new-company" className="rounded-sm border border-transparent bg-accent px-3 py-1.5 text-sm font-semibold text-on-accent no-underline hover:bg-accent-hover">
            {t("company.new")}
          </Link>
        }
      >
        {!loading && companies.length === 0 && <Notice>{t("company.noneYet")}</Notice>}
        <ul className="flex flex-col divide-y divide-border" role="radiogroup" aria-label={t("companies.inUse")}>
          {companies.map((c) => (
            <CompanyRow
              key={c.id}
              company={c}
              isCurrent={c.id === current?.id}
              onSelect={() => select(c.id)}
            />
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">{t("companies.menuHint")}</p>
      </Panel>
    </div>
  );
}

function CompanyRow({ company, isCurrent, onSelect }: { company: Company; isCurrent: boolean; onSelect: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const refresh = () => qc.invalidateQueries({ queryKey: ["companies"] });
  const upload = useMutation({
    mutationFn: async (f: File) => companiesApi.setLogo(company.id, await readBase64(f)),
    onSuccess: refresh,
    onError: (e) => setError((e as Error).message),
  });
  const remove = useMutation({ mutationFn: () => companiesApi.removeLogo(company.id), onSuccess: refresh });

  return (
    <li data-testid={`company-row-${company.name}`} className="flex flex-wrap items-center gap-3 py-2">
      <CompanyLogo company={company} size={40} />
      <div className="min-w-40 flex-1">
        <div className="font-medium">{company.name}</div>
        {isCurrent && <div className="text-xs text-muted">{t("companies.current")}</div>}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="radio" name="company-in-use" data-testid="use-company" checked={isCurrent} onChange={onSelect} />
        {t("companies.showInMenu")}
      </label>
      <input
        ref={file}
        type="file"
        accept={LOGO_TYPES.join(",")}
        data-testid="logo-file"
        className="sr-only"
        aria-label={t("companies.chooseLogo")}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          setError(undefined);
          if (!f) return;
          if (!LOGO_TYPES.includes(f.type)) return setError(t("companies.logoType"));
          if (f.size > LOGO_MAX) return setError(t("companies.logoSize"));
          upload.mutate(f);
        }}
      />
      <Button onClick={() => file.current?.click()} disabled={upload.isPending}>
        {company.hasLogo ? t("companies.replaceLogo") : t("companies.chooseLogo")}
      </Button>
      {company.hasLogo && (
        <Button variant="ghost" data-testid="remove-logo" onClick={() => remove.mutate()}>
          {t("companies.removeLogo")}
        </Button>
      )}
      <Button variant="ghost" disabled title={t("companies.configureSoon")}>{t("companies.configure")}</Button>
      {error && <p role="alert" className="w-full text-sm text-danger">{error}</p>}
    </li>
  );
}
