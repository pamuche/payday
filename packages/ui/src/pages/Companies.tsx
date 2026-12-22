import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { companiesApi, type Company } from "../api/client";
import { useCompany } from "../company";
import { CompanyLogo } from "../components/CompanyLogo";
import { Button, Notice, Panel } from "../components/ui";

// Settings › Firmen (PLAN A3b, A3c): all companies, which ones the menu shows as logos,
// which one is in use, logo, new company.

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
  const { companies, current, select, isShownInMenu, setShownInMenu, loading } = useCompany();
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
        <ul className="flex flex-col divide-y divide-border">
          {companies.map((c) => (
            <CompanyRow
              key={c.id}
              company={c}
              isCurrent={c.id === current?.id}
              shown={isShownInMenu(c.id)}
              onShown={(v) => setShownInMenu(c.id, v)}
              onSelect={() => select(c.id)}
            />
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">{t("companies.menuHint")}</p>
      </Panel>
    </div>
  );
}

function CompanyRow({ company, isCurrent, shown, onShown, onSelect }: { company: Company; isCurrent: boolean; shown: boolean; onShown: (v: boolean) => void; onSelect: () => void }) {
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
        <input type="checkbox" data-testid="show-in-menu" checked={shown || isCurrent} disabled={isCurrent} onChange={(e) => onShown(e.target.checked)} />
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
      {!isCurrent && (
        <Button variant="ghost" data-testid="use-company" onClick={onSelect}>
          {t("companies.use")}
        </Button>
      )}
      <Button onClick={() => file.current?.click()} disabled={upload.isPending}>
        {company.hasLogo ? t("companies.replaceLogo") : t("companies.chooseLogo")}
      </Button>
      {company.hasLogo && (
        <Button variant="ghost" data-testid="remove-logo" onClick={() => remove.mutate()}>
          {t("companies.removeLogo")}
        </Button>
      )}
      <Link to="/company-settings" search={{ id: company.id }} data-testid="configure" className="rounded-sm border border-border px-3 py-1 text-sm hover:bg-accent-soft">
        {t("companies.configure")}
      </Link>
      {error && <p role="alert" className="w-full text-sm text-danger">{error}</p>}
    </li>
  );
}
