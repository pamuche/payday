import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { companiesApi, type Company } from "../api/client";
import { useCompany } from "../company";
import { CompanyLogo } from "../components/CompanyLogo";
import { Button, Notice, Panel } from "../components/ui";
import { useTabs } from "../tabs/context";
import { BundleImport } from "../settings/ConfigBundle";

// Settings › Firmen (PLAN A3b): choose a company to open its settings, which ones the menu shows as
// logos, new company. Everything about one company, also its logo (A3c), is in its own sections.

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

/** `locked`: the settings of the company in use have unsaved entries, which a switch would lose. */
export function CompaniesPanel({ locked }: { locked: boolean }) {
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
              locked={locked}
            />
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">{t("companies.menuHint")}</p>
        {/* once the companies are there: the tabs belong to a company, so the page starts afresh with them */}
        {!loading && (
          <div className="mt-4 border-t border-border pt-3">
            <p className="mb-2 text-xs text-muted">{t("bundle.createHint")}</p>
            <BundleImport onDone={select} />
          </div>
        )}
      </Panel>
    </div>
  );
}

function CompanyRow({ company, isCurrent, shown, locked, onShown }: { company: Company; isCurrent: boolean; shown: boolean; locked: boolean; onShown: (v: boolean) => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { openIn } = useTabs();
  return (
    <li data-testid={`company-row-${company.name}`} className="flex flex-wrap items-center gap-3 py-1">
      <button
        type="button"
        data-testid="configure"
        disabled={locked && !isCurrent}
        title={locked && !isCurrent ? t("companies.locked") : t("companies.open")}
        onClick={() => (isCurrent ? void navigate({ to: "/settings", search: { section: "company" } }) : openIn(company.id, "/settings?section=company"))}
        className="flex min-w-60 flex-1 items-center gap-3 rounded-sm px-2 py-1.5 text-left hover:bg-subtle disabled:opacity-50"
      >
        <CompanyLogo company={company} size={40} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{company.name}</span>
          {isCurrent && <span className="block text-xs text-muted">{t("companies.current")}</span>}
        </span>
        <span aria-hidden="true" className="text-muted">›</span>
      </button>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="show-in-menu" checked={shown || isCurrent} disabled={isCurrent} onChange={(e) => onShown(e.target.checked)} />
        {t("companies.showInMenu")}
      </label>
    </li>
  );
}

/** Settings › Firma: the logo of the company in use. Saved at once. */
export function LogoPanel({ company }: { company: Company }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["companies"] });
    await qc.invalidateQueries({ queryKey: ["config-raw", company.id] }); // the version changed
  };
  const failed = (e: Error) => setError(e.message);
  const upload = useMutation({ mutationFn: async (f: File) => companiesApi.setLogo(company.id, await readBase64(f)), onSuccess: refresh, onError: failed });
  const remove = useMutation({ mutationFn: () => companiesApi.removeLogo(company.id), onSuccess: refresh, onError: failed });
  return (
    <Panel title={t("companies.logo")} className="max-w-3xl">
      <div data-testid="logo-panel" className="flex flex-wrap items-center gap-3">
        <CompanyLogo company={company} size={56} />
        <input
          ref={file}
          type="file"
          accept={LOGO_TYPES.join(",")}
          data-testid="logo-file"
          className="sr-only"
          tabIndex={-1}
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
          <Button variant="ghost" data-testid="remove-logo" onClick={() => (setError(undefined), remove.mutate())}>
            {t("companies.removeLogo")}
          </Button>
        )}
        <p className="text-xs text-muted">{t("companies.logoHint")}</p>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    </Panel>
  );
}
