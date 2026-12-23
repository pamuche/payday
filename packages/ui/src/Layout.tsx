import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useCompany } from "./company";
import { CompanyLogo } from "./components/CompanyLogo";
import { FiscalYearPill, FiscalYearProvider } from "./fiscal-year";
import { resolveMode, useThemeSetting } from "./theme/theme";

export const NAV = [
  { to: "/", key: "dashboard" },
  { to: "/book", key: "book" },
  { to: "/journal", key: "journal" },
  { to: "/accounts", key: "accounts" },
  { to: "/trial-balance", key: "trialBalance" },
  { to: "/settings", key: "settings" },
] as const;

/**
 * The companies chosen for the menu (Settings › Firmen) as logos; a click switches the company
 * in use. The name of the company in use is shown below.
 */
function CompanyBar() {
  const { t } = useTranslation();
  const { menuCompanies, current, select } = useCompany();
  if (!current) return null;
  return (
    <div className="mb-5 px-2">
      {menuCompanies.length > 1 && (
        <div
          role="group"
          aria-label={t("company.switch")}
          className="mb-2 flex flex-wrap gap-1.5"
        >
          {menuCompanies.map((c) => {
            const active = c.id === current.id;
            return (
              <button
                key={c.id}
                type="button"
                data-testid={`switch-${c.name}`}
                aria-pressed={active}
                aria-label={c.name}
                title={c.name}
                onClick={() => select(c.id)}
                className={`rounded-sm p-0.5 ${active ? "ring-2 ring-nav-text" : "opacity-70 hover:opacity-100"}`}
              >
                <CompanyLogo company={c} size={32} />
              </button>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-2">
        {menuCompanies.length <= 1 && (
          <CompanyLogo company={current} size={32} />
        )}
        <span
          data-testid="current-company"
          className="min-w-0 truncate text-sm font-semibold"
        >
          {current.name}
        </span>
      </div>
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [theme, setTheme] = useThemeSetting();
  const dark = resolveMode(theme.mode) === "dark";
  return (
    <FiscalYearProvider>
      <div className="flex min-h-screen flex-wrap bg-bg text-text">
        <aside className="w-full shrink-0 bg-nav px-3 py-4 text-nav-text md:w-52">
          <h1 className="px-2 text-lg font-bold">{t("app.title")}</h1>
          <p className="mb-4 px-2 text-xs text-nav-muted">
            {t("app.subtitle")}
          </p>
          <CompanyBar />
          <nav className="flex flex-wrap gap-0.5 md:flex-col">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                activeOptions={{ exact: n.to === "/" }}
                className="rounded-sm px-2 py-1.5 text-sm text-nav-text no-underline hover:bg-nav-active/40"
                activeProps={{
                  className: "bg-nav-active text-on-nav-active font-semibold",
                  "aria-current": "page",
                }}
              >
                {t(`nav.${n.key}`)}
              </Link>
            ))}
          </nav>
        </aside>
        <div className="min-w-0 flex-[999_1_560px]">
          <header className="flex items-center justify-end gap-2 border-b border-border bg-surface px-6 py-2">
            <FiscalYearPill />
            <button
              type="button"
              data-testid="dark-toggle"
              onClick={() =>
                setTheme({ ...theme, mode: dark ? "light" : "dark" })
              }
              className="min-h-8 rounded-sm border border-border-strong px-2 text-sm hover:bg-subtle"
            >
              {dark ? t("settings.lightMode") : t("settings.darkMode")}
            </button>
          </header>
          <main className="px-6 py-5">{children}</main>
        </div>
      </div>
    </FiscalYearProvider>
  );
}
