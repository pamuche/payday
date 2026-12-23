import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCompany } from "./company";
import { CompanyLogo } from "./components/CompanyLogo";
import { FiscalYearPill, FiscalYearProvider } from "./fiscal-year";
import { TabsProvider, useTabs } from "./tabs/context";
import { TabBar } from "./tabs/TabBar";
import { SideMenu } from "./tabs/SideMenu";

export { NAV } from "./nav";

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

/** One work area per tab: switching tabs gives the screen a fresh start with that tab's state. */
function TabMain({ children }: { children: ReactNode }) {
  const { set } = useTabs();
  return (
    <main key={set.active} className="px-6 py-5">
      {children}
    </main>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <FiscalYearProvider>
      <TabsProvider>
      <div className="flex min-h-screen flex-wrap bg-bg text-text">
        <aside className="w-full shrink-0 bg-nav px-3 py-4 text-nav-text md:w-52">
          <h1 className="px-2 text-lg font-bold">{t("app.title")}</h1>
          <p className="mb-4 px-2 text-xs text-nav-muted">
            {t("app.subtitle")}
          </p>
          <CompanyBar />
          <SideMenu />
        </aside>
        <div className="min-w-0 flex-[999_1_560px]">
          <header className="flex items-end gap-3 border-b border-border bg-surface px-6 pt-2">
            <TabBar />
            <div className="mb-1.5 shrink-0">
              <FiscalYearPill />
            </div>
          </header>
          <TabMain>{children}</TabMain>
        </div>
      </div>
      </TabsProvider>
    </FiscalYearProvider>
  );
}
