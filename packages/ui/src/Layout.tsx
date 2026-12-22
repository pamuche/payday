import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useCompany } from "./company";
import { CompanyLogo } from "./components/CompanyLogo";
import { resolveMode, useThemeSetting } from "./theme/theme";

export const NAV = [
  { to: "/", key: "dashboard" },
  { to: "/book", key: "book" },
  { to: "/journal", key: "journal" },
  { to: "/accounts", key: "accounts" },
  { to: "/trial-balance", key: "trialBalance" },
  { to: "/settings", key: "settings" },
] as const;

function CompanySwitcher() {
  const { t } = useTranslation();
  const { menuCompanies, current, select, loading } = useCompany();
  return (
    <div className="mb-5 px-2">
      <label htmlFor="company-switcher" className="text-xs text-nav-muted">{t("company.switcher")}</label>
      <div className="mt-1 flex items-center gap-2">
        {current && <CompanyLogo company={current} size={32} />}
        <select
          id="company-switcher"
          data-testid="company-switcher"
          value={current?.id ?? ""}
          disabled={loading || menuCompanies.length === 0}
          onChange={(e) => select(e.target.value)}
          className="block min-h-8 w-full min-w-0 rounded-sm border border-nav-muted bg-nav px-1.5 text-sm text-nav-text"
        >
          {menuCompanies.length === 0 && <option value="">{t("company.none")}</option>}
          {menuCompanies.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>
      <Link to="/settings" hash="companies" data-testid="manage-companies" className="mt-1 inline-block text-xs text-nav-text underline">
        {t("company.manage")}
      </Link>
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [theme, setTheme] = useThemeSetting();
  const dark = resolveMode(theme.mode) === "dark";
  return (
    <div className="flex min-h-screen flex-wrap bg-bg text-text">
      <aside className="w-full shrink-0 bg-nav px-3 py-4 text-nav-text md:w-52">
        <h1 className="px-2 text-lg font-bold">{t("app.title")}</h1>
        <p className="mb-4 px-2 text-xs text-nav-muted">{t("app.subtitle")}</p>
        <CompanySwitcher />
        <nav className="flex flex-wrap gap-0.5 md:flex-col">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              activeOptions={{ exact: n.to === "/" }}
              className="rounded-sm px-2 py-1.5 text-sm text-nav-text no-underline hover:bg-nav-active/40"
              activeProps={{ className: "bg-nav-active text-on-nav-active font-semibold", "aria-current": "page" }}
            >
              {t(`nav.${n.key}`)}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="min-w-0 flex-[999_1_560px]">
        <header className="flex items-center justify-end gap-2 border-b border-border bg-surface px-6 py-2">
          <button
            type="button"
            data-testid="dark-toggle"
            onClick={() => setTheme({ ...theme, mode: dark ? "light" : "dark" })}
            className="min-h-8 rounded-sm border border-border-strong px-2 text-sm hover:bg-subtle"
          >
            {dark ? t("settings.lightMode") : t("settings.darkMode")}
          </button>
        </header>
        <main className="px-6 py-5">{children}</main>
      </div>
    </div>
  );
}
